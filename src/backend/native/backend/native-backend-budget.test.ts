import { afterEach, describe, expect, it } from "vitest";
import {
  type LocalTarget,
  type PairedTarget,
  parseTargetName,
  type Target,
} from "../../../fleet/target.js";
import { clearSecretValues } from "../../../redaction.js";
import { WatchedBudget } from "../../../test-support/answers/watched-budget.js";
import { FakeOrcaClient, type SentRequest } from "../../../test-support/native/fake-orca-client.js";
import {
  compatibleStatus,
  okReply,
  StagedReplyServer,
} from "../../../test-support/native/fake-replies.js";
import {
  type AccountedRun,
  AnswerBudget,
  callAccounts,
  NEVER_REFUSED_CHARACTERS,
  STAGED_PART_ENVELOPE_ALLOWANCE,
} from "../../_shared/answer-budget.js";
import { ANSWER_MEMORY_FULL_MESSAGE } from "../../_shared/answer-limits.js";
import type { BackendCallOptions, BackendRequest } from "../../request.js";
import { RemoteRuntimeClientError, type RuntimeRpcResponse } from "../orca-client.js";
import { NativeBackend } from "./native-backend.js";

/**
 * The server's budget for answer text, through the native backend: what each of its requests is
 * charged to, and that every way a call ends gives back what it took, once. The fake client
 * charges each answer to the account its request was dialled in, as Orca's router with the
 * counted parse does, and refuses a request dialled in none.
 */

const PAIRED: PairedTarget = {
  kind: "paired",
  name: parseTargetName("harness"),
  environmentName: "harness",
};
const LOCAL: LocalTarget = { kind: "local", name: parseTargetName("local") };
const DEFAULTS = { timeoutMs: 5_000, outputLimitBytes: 65_536 };
/** A budget whose half for one target is the never-refused size: a larger answer is refused. */
const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;
/** What a keep-alive-sized frame charges before a call is cut off. */
const FRAME_CHARACTERS = 64;
/** A deadline short enough for a test that waits for it. */
const SHORT_TIMEOUT_MS = 50;
/** Small calls in a fleet, each on a target of its own. */
const FLEET_TARGETS = 24;
const CALLS_PER_TARGET = 4;

afterEach(() => clearSecretValues());

/** A backend over a fake client, charging this budget. */
function backendWith(client: FakeOrcaClient, answerBudget: AnswerBudget): NativeBackend {
  return new NativeBackend({
    orcaUserDataPath: "/path/to/data",
    defaults: DEFAULTS,
    dialConcurrency: 2,
    client,
    sendLocal: client.sendLocal,
    answerBudget,
  });
}

/** An rpc request on a target. */
function rpc(
  method: string,
  target: Target = PAIRED,
  options?: BackendCallOptions,
): BackendRequest {
  return {
    target,
    operation: { surface: "rpc", name: method },
    args: { kind: "rpc" },
    ...(options === undefined ? {} : { options }),
  };
}

/** Charges a frame to the account the request was dialled in, as the router would, then waits. */
async function chargedThenHeld(request: SentRequest): Promise<RuntimeRpcResponse<unknown>> {
  request.account?.charge(FRAME_CHARACTERS);
  return new Promise(() => undefined);
}

/** Waits the hops after which every closed run has freed what it kept. */
async function runsClosed(): Promise<void> {
  for (let hop = 0; hop < 2; hop += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** One way a call ends: how the fake answers the call's own request, and what the call ends with. */
interface WayOut {
  readonly respond: (
    request: SentRequest,
  ) => RuntimeRpcResponse<unknown> | Promise<RuntimeRpcResponse<unknown>>;
  readonly options?: () => BackendCallOptions;
  readonly target?: Target;
  readonly budget?: number;
  readonly ending: Record<string, unknown>;
}

/** Answers the protocol check, and the call's own request with the way out's answer. */
function clientFor(way: WayOut): FakeOrcaClient {
  const client = new FakeOrcaClient();
  client.responder = (request) =>
    request.method === "status.get" ? okReply(compatibleStatus()) : way.respond(request);
  client.localResponder = (request) =>
    request.method === "status.get" ? okReply(compatibleStatus()) : okReply({ worktrees: [] });
  return client;
}

/** Throws this error once a frame was charged, as a socket that fails mid-answer would. */
function chargedThenThrown(error: Error): WayOut["respond"] {
  return (request) => {
    request.account?.charge(FRAME_CHARACTERS);
    throw error;
  };
}

const staged = new StagedReplyServer(okReply({ text: "x".repeat(3_000) }), 3);
/**
 * A staged answer of backslashes in one part: its text (about 220,000 characters) and the
 * allowance fit the never-refused size, and its part's frame, every backslash escaped again, is
 * about twice that, past the reservation and past a small budget's half for one target.
 */
const ESCAPED_ANSWER = okReply({ text: "\\".repeat(110_000) });
const cancelling = new AbortController();

/** Answers the call's own request with this staged answer, and each part read with its part. */
function stagedFrom(server: StagedReplyServer): WayOut["respond"] {
  return (request) => server.answerPart(request.method, request.params) ?? server.stagedAnswer();
}

const WAYS_OUT: Record<string, WayOut> = {
  success: { respond: () => okReply({ worktrees: [] }), ending: { ok: true } },
  refusal: {
    respond: () => okReply({ text: "x".repeat(NEVER_REFUSED_CHARACTERS) }),
    budget: SMALL_BUDGET,
    ending: { code: "internal", orcaCode: "reply_too_large", message: ANSWER_MEMORY_FULL_MESSAGE },
  },
  "parse error": {
    respond: chargedThenThrown(new RemoteRuntimeClientError("invalid_runtime_response", "invalid")),
    ending: { code: "orca_error", orcaCode: "invalid_runtime_response" },
  },
  timeout: {
    respond: chargedThenHeld,
    options: () => ({ timeoutMs: SHORT_TIMEOUT_MS }),
    ending: { code: "timeout" },
  },
  cancellation: {
    respond: (request) => {
      queueMicrotask(() => cancelling.abort());
      return chargedThenHeld(request);
    },
    options: () => ({ signal: cancelling.signal }),
    ending: { code: "cancelled" },
  },
  "socket error": {
    respond: chargedThenThrown(new RemoteRuntimeClientError("remote_runtime_unavailable", "gone")),
    ending: { code: "target_unreachable" },
  },
  staged: { respond: stagedFrom(staged), ending: { ok: true } },
  "a staged part past its reservation": {
    respond: stagedFrom(new StagedReplyServer(ESCAPED_ANSWER, 1)),
    ending: { ok: true },
  },
  "a staged part past its reservation, refused": {
    respond: stagedFrom(new StagedReplyServer(ESCAPED_ANSWER, 1)),
    budget: SMALL_BUDGET,
    ending: {
      code: "internal",
      orcaCode: "reply_too_large",
      message: ANSWER_MEMORY_FULL_MESSAGE,
      retryable: false,
    },
  },
  local: { respond: () => okReply({ worktrees: [] }), target: LOCAL, ending: { ok: true } },
};

describe("NativeBackend: every way a call ends gives back what it took, once", () => {
  it.each(Object.entries(WAYS_OUT))("on %s", async (_name, way) => {
    const budget = new WatchedBudget(way.budget);
    const native = backendWith(clientFor(way), budget);

    const outcome = await native
      .call(rpc("worktree.list", way.target, way.options?.()))
      .then(() => ({ ok: true }))
      .catch((error: unknown) => error);
    await runsClosed();

    expect(outcome).toMatchObject(way.ending);
    expect(budget.peak).toBeGreaterThan(0);
    expect({ after: budget.heldCharacters, lowest: budget.lowest }).toEqual({
      after: 0,
      lowest: 0,
    });
  });
});

describe("NativeBackend: a staged part's frame past its reservation", () => {
  it("is refused before it is admitted, as dropped, never as not started", async () => {
    const way = WAYS_OUT["a staged part past its reservation, refused"] as WayOut;
    const budget = new WatchedBudget(way.budget);
    const answerText = JSON.stringify(ESCAPED_ANSWER);
    const reservation = answerText.length + STAGED_PART_ENVELOPE_ALLOWANCE;
    const partFrame = JSON.stringify(okReply({ text: answerText })).length;

    const failure = await backendWith(clientFor(way), budget)
      .call(rpc("worktree.list"))
      .catch((error: unknown) => error);
    await runsClosed();

    expect(failure).toMatchObject({ code: "internal", retryable: false });
    expect((failure as { serverNeverStarted?: true }).serverNeverStarted).toBeUndefined();
    expect(reservation).toBeLessThanOrEqual(NEVER_REFUSED_CHARACTERS);
    expect(budget.peak).toBeGreaterThanOrEqual(reservation);
    expect(budget.peak).toBeLessThan(partFrame);
  });
});

describe("NativeBackend: the account each of its requests is charged to", () => {
  it("dials a call's protocol check and its own request each in its run's own account", async () => {
    const client = clientFor(WAYS_OUT.success as WayOut);

    await backendWith(client, new AnswerBudget()).call(rpc("worktree.list"));

    const [check, own] = client.requests;
    expect(client.requests.map((request) => request.method)).toEqual([
      "status.get",
      "worktree.list",
    ]);
    expect([check?.account, own?.account].every((account) => account !== undefined)).toBe(true);
    expect(check?.account).not.toBe(own?.account);
  });

  it("dials every part of a staged answer in the call's own account", async () => {
    const client = clientFor(WAYS_OUT.staged as WayOut);

    await backendWith(client, new AnswerBudget()).call(rpc("worktree.list"));

    const [, own, ...parts] = client.requests;
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every((part) => part.account === own?.account)).toBe(true);
  });

  it("dials a stream's protocol check in an account, and opens its socket in none", async () => {
    const client = clientFor(WAYS_OUT.success as WayOut);
    const outside = new AnswerBudget().accountFor({ keep: () => undefined } as AccountedRun, "x");

    const subscription = await callAccounts.run(outside, () =>
      backendWith(client, new AnswerBudget()).subscribe(rpc("terminal.subscribe"), () => undefined),
    );

    expect(client.requests[0]?.account).toBeDefined();
    expect(client.requests[0]?.account).not.toBe(outside);
    expect(client.lastSocket().account).toBeUndefined();
    await subscription.close();
  });
});

describe("NativeBackend: a fleet of small calls on a full budget", () => {
  it("reads every small answer, however full the budget is", async () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const filler = budget.accountFor({ keep: () => undefined }, "filler");
    filler.reserve(budget.targetCapacity);
    const client = new FakeOrcaClient();
    client.environments = Array.from({ length: FLEET_TARGETS }, (_, index) => ({
      id: `env-${index}`,
      name: `fleet-${index}`,
      deviceToken: `fake-device-token-${index}-0123456789`,
    }));
    const native = backendWith(client, budget);
    const targets = client.environments.map(
      (environment): PairedTarget => ({
        kind: "paired",
        name: parseTargetName(environment.name),
        environmentName: environment.name,
      }),
    );

    const calls = targets.flatMap((target) =>
      Array.from({ length: CALLS_PER_TARGET }, () => native.call(rpc("worktree.list", target))),
    );
    const outcomes = await Promise.allSettled(calls);

    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toEqual([]);
    expect(budget.heldCharacters).toBeGreaterThan(budget.capacity / 2);
  });
});
