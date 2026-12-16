import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { AnswerTurns, type AnswerTurnsOptions } from "./answer-turns.js";

/**
 * On the real event loop: connections opened from another thread while one step runs, and what
 * of them the server has accepted and answered when the next step starts. The other thread waits
 * until the step has started, opens its connections, writes a request on each and says so; the
 * step blocks until then, so every request is in the kernel before the step ends, whatever the
 * machine's speed. The tests assert the order of events and counts, never a duration: the clock
 * the queue reads is injected, so a test chooses whether the step held the loop long enough for a
 * gap.
 */

/** Flag indexes in the shared buffer. */
const GO = 0;
const WRITTEN = 1;
/** The longest a step waits for the other thread, so a broken test cannot hang. */
const STEP_WAIT_MS = 10_000;
/** Connections queued during one step, more than the two poll phases between steps can accept. */
const QUEUED_CONNECTIONS = 5;
/** The hold the injected clock reports for the step: long enough for a gap of 50 ms. */
const REPORTED_HOLD_MS = 1000;
/** The major version of libuv whose `uv__server_io` was read for the gap's rule. */
const LIBUV_MAJOR_READ = 1;

/** The other thread: waits for the go, opens its connections, writes a request on each, says so. */
const CLIENT_SOURCE = `
const { workerData } = require("node:worker_threads");
const net = require("node:net");
const flags = new Int32Array(workerData.shared);
Atomics.wait(flags, ${GO}, 0);
let written = 0;
for (let index = 0; index < workerData.connections; index += 1) {
  const socket = net.connect(workerData.port, "127.0.0.1", () => {
    socket.write("GET / HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n", () => {
      written += 1;
      if (written === workerData.connections) {
        Atomics.store(flags, ${WRITTEN}, 1);
        Atomics.notify(flags, ${WRITTEN});
      }
    });
  });
  socket.on("data", () => {});
  socket.on("error", () => {});
}
`;

/** How a test's server answers: at once, or after a read on the thread pool. */
type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** What the test's server and queue do. */
interface LoopCase {
  readonly turns: AnswerTurnsOptions;
  readonly connections: number;
  readonly handler: Handler;
  /** Reports a step that held the loop for {@link REPORTED_HOLD_MS}, so the queue waits a gap. */
  readonly isLongStep: boolean;
}

/** The events of one case, in order, and the connections accepted before the next step. */
interface LoopOutcome {
  readonly events: string[];
  readonly acceptedBeforeNextStep: number;
  readonly answeredBeforeNextStep: number;
}

const opened: { server?: Server; worker?: Worker } = {};

afterEach(async () => {
  await opened.worker?.terminate();
  await new Promise((resolve) => opened.server?.close(resolve) ?? resolve(undefined));
});

/** Answers at once. */
const answerAtOnce: Handler = (_request, response) => {
  response.end("ok");
};

/** Answers after a file's status is read on the thread pool, as the audit file is. */
const answerAfterThreadPool: Handler = (_request, response) => {
  void stat(import.meta.filename).then(() => response.end("ok"));
};

/** Starts the server, recording each accept and each answer. */
async function startServer(handler: Handler, events: string[]): Promise<number> {
  const server = createServer((request, response) => {
    response.on("finish", () => events.push("answered"));
    handler(request, response);
  });
  server.on("connection", () => events.push("accepted"));
  opened.server = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

/** Starts the other thread, waiting for the go. */
async function startClient(shared: SharedArrayBuffer, port: number, connections: number) {
  const worker = new Worker(CLIENT_SOURCE, {
    eval: true,
    workerData: { shared, port, connections },
  });
  opened.worker = worker;
  await new Promise((resolve) => worker.once("online", resolve));
}

/** A clock that stands still, or jumps by the reported hold once the step has ended. */
function clockFor(isLongStep: boolean): { now: () => number; endStep: () => void } {
  let ms = 0;
  return {
    now: () => ms,
    endStep: () => {
      ms += isLongStep ? REPORTED_HOLD_MS : 0;
    },
  };
}

/** Runs two steps back to back with connections opened during the first; returns what happened. */
async function runCase(loopCase: LoopCase): Promise<LoopOutcome> {
  const events: string[] = [];
  const port = await startServer(loopCase.handler, events);
  const shared = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);
  const flags = new Int32Array(shared);
  await startClient(shared, port, loopCase.connections);
  const clock = clockFor(loopCase.isLongStep);
  const run = new AnswerTurns({ now: clock.now, ...loopCase.turns }).open();
  // A large answer: each of its steps takes a grant of its own.
  run.markHeavy();
  await run.turn("backend-redaction");
  Atomics.store(flags, GO, 1);
  Atomics.notify(flags, GO);
  Atomics.wait(flags, WRITTEN, 0, STEP_WAIT_MS);
  clock.endStep();
  events.push("step N ended");
  await run.turn("result");
  events.push("step N+1 started");
  const before = events.slice(0, events.indexOf("step N+1 started"));
  await waitFor(
    () => events.filter((event) => event === "answered").length === loopCase.connections,
  );
  return {
    events,
    acceptedBeforeNextStep: before.filter((event) => event === "accepted").length,
    answeredBeforeNextStep: before.filter((event) => event === "answered").length,
  };
}

/** Waits on the loop until a condition holds. */
async function waitFor(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

/** One connection, answered at once. */
function oneConnection(turns: AnswerTurnsOptions): LoopCase {
  return { turns, connections: 1, handler: answerAtOnce, isLongStep: false };
}

describe("AnswerTurns on the real event loop", () => {
  it("accepts and answers a connection opened during a step before the next step starts", async () => {
    const { events } = await runCase(oneConnection({}));

    expect(events).toEqual(["step N ended", "accepted", "answered", "step N+1 started"]);
  });

  it("does not, with one hop between steps: the next step starts before the request is read", async () => {
    const { events } = await runCase(oneConnection({ pollPhases: 1 }));

    expect(events).toEqual(["step N ended", "accepted", "step N+1 started", "answered"]);
  });

  it("does not, with hops outside the check phase: the next step starts in the same turn", async () => {
    const { events } = await runCase(
      oneConnection({ hop: (callback) => queueMicrotask(callback) }),
    );

    expect(events).toEqual(["step N ended", "step N+1 started", "accepted", "answered"]);
  });

  it("accepts one connection per poll phase: with the hops alone, two of five queued are accepted and one answered", async () => {
    const outcome = await runCase({
      turns: {},
      connections: QUEUED_CONNECTIONS,
      handler: answerAtOnce,
      isLongStep: false,
    });

    expect(outcome.acceptedBeforeNextStep).toBe(2);
    expect(outcome.answeredBeforeNextStep).toBe(1);
  });

  it("answers all five queued connections in the gap after a long step", async () => {
    const outcome = await runCase({
      turns: {},
      connections: QUEUED_CONNECTIONS,
      handler: answerAtOnce,
      isLongStep: true,
    });

    expect(outcome.answeredBeforeNextStep).toBe(QUEUED_CONNECTIONS);
  });

  it("does not answer a request that waits on the thread pool with the hops alone", async () => {
    const outcome = await runCase({
      turns: {},
      connections: 1,
      handler: answerAfterThreadPool,
      isLongStep: false,
    });

    expect(outcome.answeredBeforeNextStep).toBe(0);
  });

  it("answers a request that waits on the thread pool in the gap after a long step", async () => {
    const outcome = await runCase({
      turns: {},
      connections: 1,
      handler: answerAfterThreadPool,
      isLongStep: true,
    });

    expect(outcome.answeredBeforeNextStep).toBe(1);
  });

  it("runs on the libuv major whose one accept per poll phase the gap's rule was read against", () => {
    const major = Number(process.versions.uv.split(".")[0]);

    expect(
      major,
      "libuv's major version changed: read uv__server_io in deps/uv/src/unix/stream.c again and check STEP_GAP_SHARE",
    ).toBe(LIBUV_MAJOR_READ);
  });
});
