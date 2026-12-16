import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { AnswerTurns, type AnswerTurnsOptions } from "./answer-turns.js";

/**
 * On the real event loop: a connection opened from another thread while one step runs must be
 * accepted and answered before the next step starts. The other thread waits until the step has
 * started, connects, writes its request and says so; the step blocks until then, so the request is
 * in the server's socket buffer before the step ends, whatever the machine's speed. The tests
 * assert the order of events, never a duration.
 */

/** Flag indexes in the shared buffer. */
const GO = 0;
const WRITTEN = 1;
/** The longest a step waits for the other thread, so a broken test cannot hang. */
const STEP_WAIT_MS = 10_000;

/** The other thread: waits for the go, connects, writes one request, then says it is written. */
const CLIENT_SOURCE = `
const { workerData } = require("node:worker_threads");
const net = require("node:net");
const flags = new Int32Array(workerData.shared);
Atomics.wait(flags, ${GO}, 0);
const socket = net.connect(workerData.port, "127.0.0.1", () => {
  socket.write("GET / HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n", () => {
    Atomics.store(flags, ${WRITTEN}, 1);
    Atomics.notify(flags, ${WRITTEN});
  });
});
socket.on("data", () => {});
socket.on("error", () => {});
`;

const opened: { server?: Server; worker?: Worker } = {};

afterEach(async () => {
  await opened.worker?.terminate();
  await new Promise((resolve) => opened.server?.close(resolve) ?? resolve(undefined));
});

/** Runs two steps back to back with a connection opened during the first; returns the order. */
async function orderOfEvents(options: AnswerTurnsOptions): Promise<string[]> {
  const events: string[] = [];
  const server = createServer((_request, response) => {
    events.push("answered");
    response.end("ok");
  });
  opened.server = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const shared = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);
  const flags = new Int32Array(shared);
  const { port } = server.address() as AddressInfo;
  const worker = new Worker(CLIENT_SOURCE, { eval: true, workerData: { shared, port } });
  opened.worker = worker;
  await new Promise((resolve) => worker.once("online", resolve));
  const run = new AnswerTurns(options).open();
  // A large answer: each of its steps takes a grant of its own.
  run.markHeavy();
  await run.turn("backend-redaction");
  Atomics.store(flags, GO, 1);
  Atomics.notify(flags, GO);
  Atomics.wait(flags, WRITTEN, 0, STEP_WAIT_MS);
  events.push("step N ended");
  await run.turn("result");
  events.push("step N+1 started");
  await waitFor(() => events.includes("answered"));
  return events;
}

/** Waits on the loop until a condition holds. */
async function waitFor(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe("AnswerTurns on the real event loop", () => {
  it("accepts and answers a connection opened during a step before the next step starts", async () => {
    const events = await orderOfEvents({});

    expect(events).toEqual(["step N ended", "answered", "step N+1 started"]);
  });

  it("does not, with one hop between steps: the next step starts before the request is read", async () => {
    const events = await orderOfEvents({ pollPhases: 1 });

    expect(events).toEqual(["step N ended", "step N+1 started", "answered"]);
  });

  it("does not, with hops outside the check phase: the next step starts in the same turn", async () => {
    const events = await orderOfEvents({ hop: (callback) => queueMicrotask(callback) });

    expect(events).toEqual(["step N ended", "step N+1 started", "answered"]);
  });
});
