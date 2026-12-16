import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import { clearSecretValues, REDACTED, redactText } from "../../../redaction.js";
import { FakeOrcaClient } from "../../../test-support/native/fake-orca-client.js";
import { AnswerBudget } from "../../_shared/answer-budget.js";
import { AnswerSlots } from "../../_shared/answer-slots.js";
import { AnswerTurns } from "../../_shared/answer-turns.js";
import { ConcurrencyLimiter } from "../../_shared/concurrency-limiter.js";
import { CallDeadline } from "../call-deadline.js";
import { RuntimeClientError, VENDORED_ORCA_CLIENT } from "../orca-client.js";
import { LocalRuntimeChannel } from "./local-channel.js";

const TARGET = parseTargetName("local");
const RUNTIME_ID = "runtime-local-fake";
const AUTH_TOKEN = "fake-local-runtime-token-0123456789";
const TIMEOUT_MS = 5_000;

/** What the fake runtime does with one request line: a reply object, or nothing (never answer). */
type Answer = (request: {
  id: string;
  authToken: string;
  method: string;
  params: unknown;
}) => object | undefined;

/**
 * A fake local Orca runtime: newline-delimited JSON on a unix socket, published in
 * `orca-runtime.json` the way Orca's runtime publishes itself (`src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts`).
 */
async function startFakeRuntime(dataDirectory: string, answer: Answer): Promise<Server> {
  const socketPath = join(dataDirectory, "rt.sock");
  const server = createServer((socket: Socket) => {
    socket.setEncoding("utf8");
    let buffered = "";
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines.filter((each) => each.trim() !== "")) {
        const reply = answer(JSON.parse(line));
        if (reply !== undefined) {
          socket.write(`${JSON.stringify(reply)}\n`);
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  const metadata = {
    runtimeId: RUNTIME_ID,
    pid: process.pid,
    transports: [{ kind: "unix", endpoint: socketPath }],
    authToken: AUTH_TOKEN,
    startedAt: Date.now(),
  };
  writeFileSync(join(dataDirectory, "orca-runtime.json"), JSON.stringify(metadata));
  return server;
}

/** Echoes the method and whether the request carried the runtime's token. */
const echo: Answer = (request) => ({
  id: request.id,
  ok: true,
  result: {
    method: request.method,
    params: request.params,
    hadToken: request.authToken === AUTH_TOKEN,
  },
  _meta: { runtimeId: RUNTIME_ID },
});

describe("LocalRuntimeChannel with Orca's own local client", () => {
  let dataDirectory: string;
  let server: Server | undefined;

  beforeEach(() => {
    dataDirectory = mkdtempSync(join(tmpdir(), "native-local-"));
  });

  afterEach(async () => {
    clearSecretValues();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
    rmSync(dataDirectory, { recursive: true, force: true });
  });

  /** A channel over the real vendored client and the fake runtime's data directory. */
  function channel(): LocalRuntimeChannel {
    const run = new AnswerTurns().open();
    return new LocalRuntimeChannel({
      client: VENDORED_ORCA_CLIENT,
      limiter: new ConcurrencyLimiter(1),
      target: TARGET,
      orcaUserDataPath: dataDirectory,
      slots: new AnswerSlots(),
      run,
      account: new AnswerBudget().accountFor(run, TARGET),
    });
  }

  it("sends one request with the runtime's auth token and returns its reply", async () => {
    server = await startFakeRuntime(dataDirectory, echo);
    const deadline = new CallDeadline(TIMEOUT_MS);

    const reply = await channel().send("worktree.list", { limit: 2 }, deadline);

    deadline.dispose();
    expect(reply).toMatchObject({
      ok: true,
      result: { method: "worktree.list", params: { limit: 2 }, hadToken: true },
      _meta: { runtimeId: RUNTIME_ID },
    });
  });

  it("registers the runtime's auth token as a secret before using it", async () => {
    server = await startFakeRuntime(dataDirectory, echo);
    const deadline = new CallDeadline(TIMEOUT_MS);

    await channel().send("status.get", undefined, deadline);

    deadline.dispose();
    expect(redactText(AUTH_TOKEN)).toBe(REDACTED);
  });

  it("passes an Orca failure reply through", async () => {
    server = await startFakeRuntime(dataDirectory, (request) => ({
      id: request.id,
      ok: false,
      error: { code: "method_not_found", message: "Unknown method" },
      _meta: { runtimeId: RUNTIME_ID },
    }));
    const deadline = new CallDeadline(TIMEOUT_MS);

    const reply = await channel().send("no.such.method", undefined, deadline);

    deadline.dispose();
    expect(reply).toMatchObject({ ok: false, error: { code: "method_not_found" } });
  });

  it("reports a missing runtime without naming the metadata path", async () => {
    const deadline = new CallDeadline(TIMEOUT_MS);

    const sending = channel().send("status.get", undefined, deadline);

    await expect(sending).rejects.toBeInstanceOf(RuntimeClientError);
    await expect(sending).rejects.toMatchObject({
      code: "runtime_unavailable",
      message: "The local Orca runtime is not running, or its metadata cannot be read.",
    });
    deadline.dispose();
  });

  it("rejects with Orca's error when the runtime's socket is gone", async () => {
    server = await startFakeRuntime(dataDirectory, echo);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
    const deadline = new CallDeadline(TIMEOUT_MS);

    const sending = channel().send("status.get", undefined, deadline);

    await expect(sending).rejects.toMatchObject({ code: "runtime_unavailable" });
    deadline.dispose();
  });

  it("stops waiting when the call is cancelled after the runtime received it", async () => {
    const caller = new AbortController();
    server = await startFakeRuntime(dataDirectory, () => {
      caller.abort();
      return undefined;
    });
    const deadline = new CallDeadline(TIMEOUT_MS, caller.signal);

    const sending = channel().send("status.get", undefined, deadline);

    await expect(sending).rejects.toBeDefined();
    expect(deadline.signal.aborted).toBe(true);
    deadline.dispose();
  });

  it("rejects at once when the call is already cancelled", async () => {
    const client = new FakeOrcaClient();
    const run = new AnswerTurns().open();
    const local = new LocalRuntimeChannel({
      client,
      limiter: new ConcurrencyLimiter(1),
      target: TARGET,
      orcaUserDataPath: dataDirectory,
      slots: new AnswerSlots(),
      run,
      account: new AnswerBudget().accountFor(run, TARGET),
    });
    const deadline = new CallDeadline(TIMEOUT_MS, AbortSignal.abort());

    await expect(local.send("status.get", undefined, deadline)).rejects.toBeDefined();
    deadline.dispose();
  });
});
