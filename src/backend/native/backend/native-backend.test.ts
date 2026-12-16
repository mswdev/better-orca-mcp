import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type LocalTarget,
  type PairedTarget,
  parseTargetName,
  type Target,
} from "../../../fleet/target.js";
import { clearSecretValues, WITHHELD_TOO_LONG } from "../../../redaction.js";
import {
  FAKE_HOST_PUBLIC_KEY,
  FakeOrcaClient,
} from "../../../test-support/native/fake-orca-client.js";
import {
  compatibleStatus,
  failedReply,
  okReply,
  StagedReplyServer,
  tooOldStatus,
} from "../../../test-support/native/fake-replies.js";
import { ManualPacerClock } from "../../../test-support/native/manual-pacer-clock.js";
import {
  okLine,
  ScriptedLocalRuntime,
  type ScriptedRequest,
} from "../../../test-support/native/scripted-local-runtime.js";
import {
  ANSWER_CANCELLED_MESSAGE,
  ANSWER_TEXT_LIMITS,
  ANSWER_TOO_LARGE_MESSAGE,
  MAX_ANSWER_BYTES,
  PAIRED_ANSWER_TEXT_LIMITS,
} from "../../_shared/answer-limits.js";
import { FREE_ANSWER_BYTES } from "../../_shared/answer-slots.js";
import { AnswerTurns } from "../../_shared/answer-turns.js";
import type { BackendSubscriptionEvent } from "../../backend.js";
import type { BackendCallOptions, BackendRequest } from "../../request.js";
import { DEFAULT_FRAME_LIMITS } from "../frame-pacer.js";
import { RemoteRuntimeClientError } from "../orca-client.js";
import { MAX_STAGED_REPLY_LENGTH } from "../paired-channel.js";
import { INLINE_LINE_BYTES } from "./local-socket-request.js";
import { NativeBackend, type NativeBackendOptions } from "./native-backend.js";
import { DEFAULT_SUBSCRIPTION_LIMITS } from "./subscription-limits.js";

const PAIRED: PairedTarget = {
  kind: "paired",
  name: parseTargetName("harness"),
  environmentName: "harness",
};
const LOCAL: LocalTarget = { kind: "local", name: parseTargetName("local") };
const DEFAULTS = { timeoutMs: 5_000, outputLimitBytes: 10_000 };

/** A backend over a fake client. */
function backendWith(
  client: FakeOrcaClient,
  options: Partial<NativeBackendOptions> = {},
): NativeBackend {
  return new NativeBackend({
    orcaUserDataPath: "/path/to/data",
    defaults: DEFAULTS,
    dialConcurrency: 2,
    client,
    sendLocal: client.sendLocal,
    subscriptionLimits: { ...DEFAULT_SUBSCRIPTION_LIMITS, maxPerTarget: 1, closeWaitMs: 50 },
    ...options,
  });
}

/** An rpc request on the paired target. */
function rpc(method: string, params?: unknown, options?: BackendCallOptions): BackendRequest {
  return {
    target: PAIRED,
    operation: { surface: "rpc", name: method },
    args: { kind: "rpc", ...(params === undefined ? {} : { params }) } as BackendRequest["args"],
    ...(options === undefined ? {} : { options }),
  };
}

/** The same request on another target. */
function on(target: Target, request: BackendRequest): BackendRequest {
  return { ...request, target };
}

/** The methods the fake received on sockets of their own. */
function methodsSent(client: FakeOrcaClient): string[] {
  return client.requests.map((request) => request.method);
}

afterEach(() => clearSecretValues());

describe("NativeBackend: construction", () => {
  it("is the native backend, with Orca's vendored client by default", () => {
    const backend = new NativeBackend({
      orcaUserDataPath: "/path/to/data",
      defaults: DEFAULTS,
      dialConcurrency: 1,
    });

    expect(backend.kind).toBe("native");
  });

  it("drops store warnings unless given a sink", () => {
    const client = new FakeOrcaClient();
    const warnings: string[] = [];

    backendWith(client);
    backendWith(client, { warn: (message) => warnings.push(message) });
    for (const sink of client.warningSinks) {
      sink("store warning at /path/to/data");
    }

    expect(warnings).toEqual(["store warning at /path/to/data"]);
  });
});

describe("NativeBackend.call", () => {
  it("checks the protocol once, then calls, returning native meta with the runtime id", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client);

    const first = await backend.call(rpc("worktree.list", { limit: 1 }));
    await backend.call(rpc("worktree.list"));

    expect(methodsSent(client)).toEqual(["status.get", "worktree.list", "worktree.list"]);
    expect(client.requests[1]?.params).toEqual({ limit: 1 });
    expect(first.data).toEqual({ method: "worktree.list" });
    expect(first.meta).toMatchObject({
      backend: "native",
      runtimeId: "runtime-fake-1",
      truncated: false,
    });
  });

  it("calls the local target over the local socket", async () => {
    const client = new FakeOrcaClient();

    const result = await backendWith(client).call(on(LOCAL, rpc("worktree.list")));

    expect(client.localRequests.map((request) => request.method)).toEqual([
      "status.get",
      "worktree.list",
    ]);
    expect(client.requests).toEqual([]);
    expect(result.meta.target).toBe("local");
  });

  it("takes the connection from the saved pairing, never from the request", async () => {
    const client = new FakeOrcaClient();
    const params = {
      endpoint: "wss://192.0.2.10:1",
      hostPublicKeyB64: "attacker-key",
      deviceToken: "attacker-token",
      orchestrationRequestId: "attacker-request",
    };

    await backendWith(client).call(rpc("worktree.list", params));

    for (const request of client.requests) {
      expect(request.connection.endpoint).toBe("wss://orca.example.com:6768");
      expect(request.connection.hostPublicKeyB64).toBe(FAKE_HOST_PUBLIC_KEY);
      expect(request.envelope).toBeUndefined();
      expect(request.validateStatus).toBeUndefined();
    }
    expect(client.requests[1]?.params).toEqual(params);
  });

  it("pages a long result and serves the next page without calling Orca", async () => {
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : okReply({ text: "x".repeat(100) });
    const backend = backendWith(client);

    const first = await backend.call(rpc("files.read", undefined, { outputLimitBytes: 40 }));
    const second = await backend.call(
      rpc("files.read", undefined, {
        outputLimitBytes: 40,
        cursor: first.meta.nextCursor as string,
      }),
    );

    expect(first.meta.truncated).toBe(true);
    expect(typeof second.data).toBe("string");
    expect(methodsSent(client)).toEqual(["status.get", "files.read"]);
  });

  it("refuses a staged answer over 20 Mi characters unread, whatever the output limit", async () => {
    const client = new FakeOrcaClient();
    const handle = { replyId: "staged-1", length: MAX_STAGED_REPLY_LENGTH + 1 };
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : failedReply("reply_staged", "staged", handle);
    const backend = backendWith(client, {
      defaults: { ...DEFAULTS, outputLimitBytes: 16 * 1024 * 1024 },
    });

    const calling = backend.call(rpc("files.list"));

    await expect(calling).rejects.toMatchObject({
      code: "internal",
      orcaCode: "reply_too_large",
      retryable: false,
      message: expect.stringContaining("Ask for less"),
    });
    expect(methodsSent(client)).toEqual(["status.get", "files.list"]);
  });

  it("reads a staged answer many times the output limit, and pages it", async () => {
    const client = new FakeOrcaClient();
    const text = "x".repeat(100 * DEFAULTS.outputLimitBytes);
    const staged = new StagedReplyServer(okReply({ text }), 3);
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : (staged.answerPart(request.method, request.params) ?? staged.stagedAnswer());

    const result = await backendWith(client).call(rpc("files.list"));

    expect(result.meta.truncated).toBe(true);
    expect(result.meta.nextCursor).toEqual(expect.any(String));
    expect(staged.partsRead).toHaveLength(3);
  });

  it("refuses a streaming method without contacting Orca", async () => {
    const client = new FakeOrcaClient();

    const calling = backendWith(client).call(rpc("terminal.subscribe", { terminal: "term_1" }));

    await expect(calling).rejects.toMatchObject({
      code: "not_supported",
      message: expect.stringMatching(/subscribe/),
    });
    expect(client.requests).toEqual([]);
  });

  it.each([
    ["method_not_found", "not_supported"],
    ["invalid_argument", "invalid_arguments"],
    ["something_else", "orca_error"],
  ])("maps Orca's %s reply to %s", async (orcaCode, code) => {
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      request.method === "status.get" ? okReply(compatibleStatus()) : failedReply(orcaCode);

    await expect(backendWith(client).call(rpc("worktree.list"))).rejects.toMatchObject({
      code,
      orcaCode,
    });
  });

  it("sends nothing after an incompatible protocol verdict", async () => {
    const client = new FakeOrcaClient();
    client.responder = () => okReply(tooOldStatus());

    await expect(backendWith(client).call(rpc("worktree.list"))).rejects.toMatchObject({
      code: "incompatible_protocol",
    });
    expect(methodsSent(client)).toEqual(["status.get"]);
  });

  it("checks the protocol again after another runtime answers", async () => {
    const client = new FakeOrcaClient();
    let runtimeId = "runtime-a";
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus(), runtimeId)
        : okReply({}, runtimeId);
    const backend = backendWith(client);

    await backend.call(rpc("worktree.list"));
    runtimeId = "runtime-b";
    await backend.call(rpc("worktree.list"));
    await backend.call(rpc("worktree.list"));

    expect(methodsSent(client)).toEqual([
      "status.get",
      "worktree.list",
      "worktree.list",
      "status.get",
      "worktree.list",
    ]);
  });

  it("times out", async () => {
    const client = new FakeOrcaClient();
    client.responder = () => new Promise(() => undefined);

    const calling = backendWith(client).call(rpc("worktree.list", undefined, { timeoutMs: 20 }));

    await expect(calling).rejects.toMatchObject({ code: "timeout", target: "harness" });
  });

  it("is cancelled by the caller's signal", async () => {
    const client = new FakeOrcaClient();
    const caller = new AbortController();
    client.responder = () => {
      caller.abort();
      return new Promise(() => undefined);
    };

    const calling = backendWith(client).call(
      rpc("worktree.list", undefined, { signal: caller.signal }),
    );

    await expect(calling).rejects.toMatchObject({ code: "cancelled" });
  });

  it("refuses a target with no single saved pairing", async () => {
    const client = new FakeOrcaClient();
    const unknown: PairedTarget = { ...PAIRED, environmentName: "nowhere" };

    await expect(backendWith(client).call(on(unknown, rpc("worktree.list")))).rejects.toMatchObject(
      {
        code: "target_unauthenticated",
      },
    );
  });

  it("maps a client error and anything unexpected", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client);
    client.responder = () => {
      throw new RemoteRuntimeClientError(
        "remote_runtime_unavailable",
        "connect ECONNREFUSED 192.0.2.10",
      );
    };
    const unreachable = backend.call(rpc("worktree.list"));
    await expect(unreachable).rejects.toMatchObject({
      code: "target_unreachable",
      retryable: true,
    });

    client.responder = () => {
      throw new TypeError("bug");
    };
    await expect(backend.call(rpc("worktree.list"))).rejects.toMatchObject({ code: "internal" });
  });

  it("opens at most the dial limit of sockets to one target at once", async () => {
    const client = new FakeOrcaClient();
    let open = 0;
    let mostOpen = 0;
    client.responder = async (request) => {
      open += 1;
      mostOpen = Math.max(mostOpen, open);
      await new Promise((resolve) => setImmediate(resolve));
      open -= 1;
      return request.method === "status.get" ? okReply(compatibleStatus()) : okReply({});
    };
    const backend = backendWith(client, { dialConcurrency: 1 });

    await Promise.all([1, 2, 3].map(() => backend.call(rpc("worktree.list"))));

    expect(mostOpen).toBe(1);
  });
});

describe("NativeBackend.call on the local target, over a real socket", () => {
  let runtime: ScriptedLocalRuntime | undefined;
  afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
  });

  /** A compatible status, then an answer one byte over the cap. */
  function overTheCap(request: ScriptedRequest) {
    const result =
      request.method === "status.get" ? compatibleStatus() : "a".repeat(MAX_ANSWER_BYTES);
    return [{ write: okLine(request, result) }];
  }

  it("checks the runtime's compatibility, then refuses an answer over the cap once, unretried", async () => {
    runtime = await ScriptedLocalRuntime.start(overTheCap);
    const client = new FakeOrcaClient();
    client.metadata = runtime.metadata() as typeof client.metadata;

    const calling = backendWith(client, { sendLocal: undefined }).call(
      on(LOCAL, rpc("worktree.list")),
    );

    await expect(calling).rejects.toMatchObject({
      code: "internal",
      orcaCode: "reply_too_large",
      retryable: false,
      message: expect.stringContaining("Ask for less"),
    });
    const methods = runtime.requestLines.map((line) => JSON.parse(line).method);
    expect(methods).toEqual(["status.get", "worktree.list"]);
  });
});

describe("NativeBackend.subscribe", () => {
  /** Collects a subscription's events. */
  function collector(): {
    events: BackendSubscriptionEvent[];
    onEvent: (event: BackendSubscriptionEvent) => void;
  } {
    const events: BackendSubscriptionEvent[] = [];
    return { events, onEvent: (event) => events.push(event) };
  }

  it("refuses the local target: live events need a paired target", async () => {
    const backend = backendWith(new FakeOrcaClient());

    const subscribing = backend.subscribe(
      on(LOCAL, rpc("terminal.subscribe", {})),
      () => undefined,
    );

    await expect(subscribing).rejects.toMatchObject({
      code: "not_supported",
      message: expect.stringMatching(/paired target/),
    });
  });

  it("refuses a method that answers once", async () => {
    const backend = backendWith(new FakeOrcaClient());

    await expect(backend.subscribe(rpc("status.get"), () => undefined)).rejects.toMatchObject({
      code: "not_supported",
      message: expect.stringMatching(/call it/),
    });
  });

  it("checks the protocol, opens the stream and delivers its events", async () => {
    const client = new FakeOrcaClient();
    const { events, onEvent } = collector();

    const subscription = await backendWith(client).subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      onEvent,
    );
    client.lastSocket().deliver({ chunk: "hello" });

    expect(methodsSent(client)).toEqual(["status.get"]);
    expect(events).toEqual([{ type: "data", data: { chunk: "hello" } }]);
    await subscription.close();
  });

  it("makes a target's subscriptions share one pause, so they take turns", async () => {
    const client = new FakeOrcaClient();
    const clock = new ManualPacerClock();
    const backend = backendWith(client, {
      pacerClock: clock,
      subscriptionLimits: { ...DEFAULT_SUBSCRIPTION_LIMITS, maxPerTarget: 2, closeWaitMs: 50 },
    });
    const first = collector();
    const second = collector();
    const one = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "t1" }),
      first.onEvent,
    );
    const two = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "t2" }),
      second.onEvent,
    );

    client.sockets[0]?.deliver({ chunk: "one" });
    client.sockets[1]?.deliver({ chunk: "two" });
    const heldByThePause = [...second.events];
    clock.advance(1);

    expect(first.events).toEqual([{ type: "data", data: { chunk: "one" } }]);
    expect(heldByThePause).toEqual([]);
    expect(second.events).toEqual([{ type: "data", data: { chunk: "two" } }]);
    await one.close();
    await two.close();
  });

  it("bounds each stream frame by the configured frame limits", async () => {
    const client = new FakeOrcaClient();
    const { events, onEvent } = collector();
    const backend = backendWith(client, {
      frameLimits: { ...DEFAULT_FRAME_LIMITS, maxCharacters: 3 },
    });

    const subscription = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      onEvent,
    );
    client.lastSocket().deliver({ chunk: "hello" });

    expect(events).toEqual([{ type: "data", data: { withheld: WITHHELD_TOO_LONG } }]);
    await subscription.close();
  });

  it("checks the protocol again when the connection is lost", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client);
    const subscription = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      () => undefined,
    );

    client.lastSocket().drop();
    await vi.waitFor(() => expect(client.sockets).toHaveLength(2));

    expect(methodsSent(client)).toEqual(["status.get", "status.get"]);
    await subscription.close();
  });

  it("caps subscriptions per target and frees a place on close", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client);
    const first = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      () => undefined,
    );

    const overCap = backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_2" }),
      () => undefined,
    );
    await expect(overCap).rejects.toMatchObject({ code: "backend_unavailable" });
    await first.close();
    const again = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_2" }),
      () => undefined,
    );

    await again.close();
  });

  it("closes every subscription on closeAll", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client, {
      subscriptionLimits: { ...DEFAULT_SUBSCRIPTION_LIMITS, closeWaitMs: 50 },
    });
    await backend.subscribe(rpc("terminal.subscribe", { terminal: "term_1" }), () => undefined);
    await backend.subscribe(rpc("terminal.subscribe", { terminal: "term_2" }), () => undefined);

    await backend.closeAll();

    expect(client.sockets.map((socket) => socket.isClosed)).toEqual([true, true]);
  });

  it("is cancelled by a signal that is already aborted, and gives its place back", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client);

    const cancelled = backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }, { signal: AbortSignal.abort() }),
      () => undefined,
    );

    await expect(cancelled).rejects.toMatchObject({ code: "cancelled" });
    const subscription = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      () => undefined,
    );
    await subscription.close();
  });

  it("is cancelled while opening", async () => {
    const client = new FakeOrcaClient();
    const caller = new AbortController();
    let release: () => void = () => undefined;
    client.subscribeHeldUntil = new Promise((resolve) => {
      release = resolve;
    });

    const subscribing = backendWith(client).subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }, { signal: caller.signal }),
      () => undefined,
    );
    await vi.waitFor(() => expect(methodsSent(client)).toEqual(["status.get"]));
    caller.abort();
    release();

    await expect(subscribing).rejects.toMatchObject({ code: "cancelled" });
    expect(client.sockets).toEqual([]);
  });

  it("maps a failure to open, and gives its place back", async () => {
    const client = new FakeOrcaClient();
    const backend = backendWith(client);
    client.subscribeFailures.push(new RemoteRuntimeClientError("unauthorized", "revoked"));

    const failing = backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      () => undefined,
    );

    await expect(failing).rejects.toMatchObject({ code: "target_unauthenticated" });
    const subscription = await backend.subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      () => undefined,
    );
    await subscription.close();
  });

  it("stays open when the request's signal aborts after it opened", async () => {
    const client = new FakeOrcaClient();
    const caller = new AbortController();
    const { events, onEvent } = collector();
    const subscription = await backendWith(client).subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }, { signal: caller.signal }),
      onEvent,
    );

    caller.abort();
    client.lastSocket().deliver({ chunk: "still here" });

    expect(client.lastSocket().closeCalls).toBe(0);
    expect(events).toHaveLength(1);
    await subscription.close();
  });
});

describe("NativeBackend: answers read in turns", () => {
  /** A client staging every answer of `files.list` in three parts. */
  function stagingClient(): FakeOrcaClient {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(okReply({ text: "x".repeat(3_000) }), 3);
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : (staged.answerPart(request.method, request.params) ?? staged.stagedAnswer());
    return client;
  }

  it("reads a staged answer's steps in the run's turns, each its own grant", async () => {
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));

    await backendWith(stagingClient(), { turns }).call(rpc("files.list"));

    expect(steps).toEqual(["count-and-parse", "result-count", "backend-redaction", "result"]);
  });

  it.each([
    [
      "a small one-frame answer runs its steps in one grant",
      10,
      ["grant:result-count", "step:backend-redaction", "step:result"],
    ],
    [
      "a one-frame answer past 1 MiB gives each step after its count a grant of its own",
      FREE_ANSWER_BYTES + 1,
      ["grant:result-count", "grant:backend-redaction", "grant:result"],
    ],
  ])("%s", async (_label, length, expected) => {
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : okReply({ text: "x".repeat(length) });
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch(
      (record) =>
        (record.kind === "grant" || record.kind === "step") &&
        steps.push(`${record.kind}:${record.step}`),
    );
    const backend = backendWith(client, {
      turns,
      defaults: { ...DEFAULTS, outputLimitBytes: 2 * FREE_ANSWER_BYTES },
    });

    await backend.call(rpc("files.list"));

    expect(steps).toEqual(expected);
  });

  it("gives the answer-cancelled error, not a deadline's, when cancelled while the answer waits", async () => {
    const hops: (() => void)[] = [];
    const turns = new AnswerTurns({ hop: (callback) => hops.push(callback) });
    const controller = new AbortController();
    const answerRun = turns.open(controller.signal);
    const backend = backendWith(stagingClient(), { turns });

    const calling = backend.call(
      rpc("files.list", undefined, { signal: controller.signal, answerRun }),
    );
    while (hops.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    controller.abort();

    await expect(calling).rejects.toMatchObject({
      code: "cancelled",
      retryable: false,
      message: ANSWER_CANCELLED_MESSAGE,
    });
  });

  it("shapes Orca's error in a turn, after the deadline", async () => {
    const client = new FakeOrcaClient();
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : failedReply("worktree_not_found", "No such worktree.");
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));

    const error = await backendWith(client, { turns })
      .call(rpc("files.list"))
      .catch((caught) => caught);

    expect(error).toMatchObject({ code: "orca_error", orcaCode: "worktree_not_found" });
    expect(steps).toEqual(["error-shaping"]);
  });
});

describe("NativeBackend: an answer whose parse turn comes after the deadline", () => {
  /** The call's time limit: long enough for the answer to arrive, short beside the held turn. */
  const SHORT_TIMEOUT_MS = 250;
  /** The refusal of an answer Orca gave: Orca ran the call, so it is not a timeout. */
  const REFUSED_AFTER_ANSWER = {
    code: "internal",
    orcaCode: "reply_too_large",
    retryable: false,
    message: ANSWER_TOO_LARGE_MESSAGE,
  };
  let runtime: ScriptedLocalRuntime | undefined;
  afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
  });

  /**
   * Calls `files.list` on the target with the queue's hops held: once the answer is here and asks
   * for its parse turn, waits past the deadline, then lets the steps run.
   */
  async function callPastDeadline(client: FakeOrcaClient, target: Target): Promise<unknown> {
    const hops: (() => void)[] = [];
    const turns = new AnswerTurns({ hop: (callback) => hops.push(callback) });
    const sendLocal = target.kind === "local" ? undefined : client.sendLocal;
    const options = { timeoutMs: SHORT_TIMEOUT_MS };
    const calling = backendWith(client, { turns, sendLocal })
      .call(on(target, rpc("files.list", undefined, options)))
      .catch((error: unknown) => error);
    let isSettled = false;
    void calling.then(() => {
      isSettled = true;
    });
    while (hops.length === 0) {
      await delay(1);
    }
    await delay(SHORT_TIMEOUT_MS * 2);
    while (!isSettled) {
      hops.shift()?.();
      await delay(1);
    }
    return calling;
  }

  /** A client whose local runtime answers `files.list` on one long line holding `result`. */
  async function localAnswering(result: unknown): Promise<FakeOrcaClient> {
    runtime = await ScriptedLocalRuntime.start((request) => [
      { write: okLine(request, request.method === "status.get" ? compatibleStatus() : result) },
    ]);
    const client = new FakeOrcaClient();
    client.metadata = runtime.metadata() as typeof client.metadata;
    return client;
  }

  /** A client whose paired runtime stages its answer to `files.list` in two parts. */
  function pairedStaging(result: unknown): FakeOrcaClient {
    const client = new FakeOrcaClient();
    const staged = new StagedReplyServer(okReply(result), 2);
    client.responder = (request) =>
      request.method === "status.get"
        ? okReply(compatibleStatus())
        : (staged.answerPart(request.method, request.params) ?? staged.stagedAnswer());
    return client;
  }

  /** Padding that makes a local answer's line longer than the lines parsed where they arrive. */
  const LONG_PAD = "a".repeat(INLINE_LINE_BYTES * 2);

  it("returns a local answer that waits past its deadline for its turn", async () => {
    const client = await localAnswering({ pad: LONG_PAD });

    const outcome = await callPastDeadline(client, LOCAL);

    expect(outcome).toMatchObject({ meta: { target: "local" } });
  });

  it("says a local answer refused after its deadline was run by Orca, not timed out", async () => {
    const client = await localAnswering({
      pad: LONG_PAD,
      deep: nestedArrays(ANSWER_TEXT_LIMITS.maxDepth),
    });

    const outcome = await callPastDeadline(client, LOCAL);

    expect(outcome).toMatchObject(REFUSED_AFTER_ANSWER);
  });

  it("returns a staged answer that waits past its deadline for its turn", async () => {
    const outcome = await callPastDeadline(pairedStaging({ text: "x".repeat(3_000) }), PAIRED);

    expect(outcome).toMatchObject({ meta: { target: "harness" } });
  });

  it("says a staged answer refused after its deadline was run by Orca, not timed out", async () => {
    const result = nestedArrays(PAIRED_ANSWER_TEXT_LIMITS.maxDepth);

    const outcome = await callPastDeadline(pairedStaging(result), PAIRED);

    expect(outcome).toMatchObject(REFUSED_AFTER_ANSWER);
  });
});

/** Arrays nested `depth` deep. */
function nestedArrays(depth: number): unknown {
  let value: unknown = [];
  for (let level = 1; level < depth; level += 1) {
    value = [value];
  }
  return value;
}

describe("NativeBackend: the protocol check read in a run of its own", () => {
  /** A client staging both its `status.get` answer and the call's, each read in parts. */
  function stagingBoth(): { client: FakeOrcaClient; order: string[] } {
    const client = new FakeOrcaClient();
    const status = new StagedReplyServer(okReply(compatibleStatus()), 2);
    const answer = new StagedReplyServer(okReply({ text: "x".repeat(3_000) }), 3);
    const order: string[] = [];
    let reading = status;
    client.responder = (request) => {
      order.push(request.method);
      if (request.method === "status.get") {
        reading = status;
        return status.stagedAnswer();
      }
      if (request.method === "files.list") {
        reading = answer;
        return answer.stagedAnswer();
      }
      return reading.answerPart(request.method, request.params) ?? answer.stagedAnswer();
    };
    return { client, order };
  }

  it("reads a stream's staged check answer in a turn of the queue, then opens the stream", async () => {
    const client = new FakeOrcaClient();
    const status = new StagedReplyServer(
      okReply({ ...compatibleStatus(), padding: "x".repeat(200_000) }),
      3,
    );
    client.responder = (request) =>
      status.answerPart(request.method, request.params) ?? status.stagedAnswer();
    const turns = new AnswerTurns();
    const order: string[] = [];
    turns.watch((record) => {
      if (record.kind === "grant" || record.kind === "release") {
        order.push(`${record.kind}:${record.kind === "grant" ? record.step : record.run}`);
      }
    });
    const subscribe = client.subscribeRemoteRuntimeTransport;
    Object.assign(client, {
      subscribeRemoteRuntimeTransport: (...args: Parameters<typeof subscribe>) => {
        order.push("stream dialled");
        return subscribe(...args);
      },
    });

    const subscription = await backendWith(client, { turns }).subscribe(
      rpc("terminal.subscribe", { terminal: "term_1" }),
      () => undefined,
    );

    expect(order).toEqual(["grant:count-and-parse", "stream dialled"]);
    // The check's run frees its staged answer's slot in the check phase after it closed.
    await new Promise((resolve) => setImmediate(resolve));
    expect(order.at(-1)).toBe("release:1");
    await subscription.close();
  });

  it("parses a staged check answer in a turn, then reads the call's staged answer with the slot", async () => {
    const { client } = stagingBoth();
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch(
      (record) =>
        (record.kind === "grant" || record.kind === "release") &&
        steps.push(`${record.kind}:${record.run}`),
    );

    const result = await backendWith(client, { turns }).call(rpc("files.list"));

    expect(result.meta.truncated).toBe(false);
    expect(steps.slice(0, 2)).toEqual(["grant:2", "release:2"]);
    expect(steps).toContain("grant:1");
  });

  it("shapes a failing check's error in a turn on the local target too", async () => {
    const client = new FakeOrcaClient();
    client.localResponder = () => failedReply("runtime_unavailable", "Not ready.");
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));

    const error = await backendWith(client, { turns })
      .call(on(LOCAL, rpc("files.list")))
      .catch((caught) => caught);

    expect(error).toMatchObject({ orcaCode: "runtime_unavailable" });
    expect(steps).toEqual(["error-shaping"]);
  });

  it("shapes a failing check's error in a turn", async () => {
    const client = new FakeOrcaClient();
    client.responder = () => failedReply("runtime_unavailable", "Not ready.");
    const turns = new AnswerTurns();
    const steps: string[] = [];
    turns.watch((record) => record.kind === "grant" && steps.push(record.step));

    const error = await backendWith(client, { turns })
      .call(rpc("files.list"))
      .catch((caught) => caught);

    expect(error).toMatchObject({ orcaCode: "runtime_unavailable" });
    expect(steps).toEqual(["error-shaping"]);
  });
});
