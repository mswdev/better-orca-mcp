import { afterEach, describe, expect, it } from "vitest";
import { getClassificationLookup } from "../../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../../catalog/operation.js";
import { loadEnv } from "../../../config/env.js";
import { createLocalTarget, createPairedTarget, type Target } from "../../../fleet/target.js";
import {
  type CatalogCallOutcome,
  callCatalogOperation,
} from "../../../policy/access/catalog-call.js";
import type { GatedCaller } from "../../../policy/access/gated-call.js";
import { createPolicyConfig } from "../../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../../policy/engine/policy-gate.js";
import { clearSecretValues } from "../../../redaction.js";
import { FakeBackend, stdioAuth } from "../../../test-support/gate/gate-fakes.js";
import {
  FAKE_DEVICE_TOKEN,
  FakeOrcaClient,
  type SentRequest,
} from "../../../test-support/native/fake-orca-client.js";
import {
  compatibleStatus,
  failedReply,
  okReply,
} from "../../../test-support/native/fake-replies.js";
import { AnswerSlots } from "../../_shared/answer-slots.js";
import { AnswerTurns } from "../../_shared/answer-turns.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import { SurfaceBackendRouter } from "../../backend-router.js";
import type { RuntimeRpcResponse } from "../orca-client.js";
import { NativeBackend } from "./native-backend.js";

/**
 * Through the gate, as a tool calls: a paired call keeps its target's slot until its run closes,
 * so a target is not dialled again until an answer already here has run its steps. The queue's
 * hops are driven by hand, so a run stays open, its answer waiting for a turn, until the test
 * lets it go on.
 */

/** Calls one target may have dialled at once. */
const SETTING = 2;
/**
 * The deadline of a call in a test that does not wait for one to pass: longer than any test runs.
 * A worker that a loaded machine pauses for longer than a short deadline would otherwise see the
 * calls it holds time out, which is the code doing its job, not the behaviour these tests check.
 */
const UNREACHED_TIMEOUT_MS = 600_000;
/** The deadline of a call in a test that waits for it to pass. */
const EXPIRING_TIMEOUT_MS = 300;
/** A second target's device token, so the fake tells the targets' requests apart. */
const OTHER_DEVICE_TOKEN = "other-device-token-0123456789";
const HARNESS = createPairedTarget({ name: "harness", environmentName: "harness" });
const OTHER = createPairedTarget({ name: "other", environmentName: "other" });
const READ = parseOperationAddress("rpc:worktree.ps");

afterEach(() => clearSecretValues());

/**
 * A gate over a native backend whose queue hops only when the test says.
 *
 * @param timeoutMs - Every call's deadline: {@link UNREACHED_TIMEOUT_MS} unless the test waits for
 *   one to pass.
 */
function composition(timeoutMs = UNREACHED_TIMEOUT_MS) {
  const hops: (() => void)[] = [];
  const turns = new AnswerTurns({ hop: (callback) => hops.push(callback) });
  const client = new FakeOrcaClient();
  client.environments = [
    { id: "env-1", name: "harness", deviceToken: FAKE_DEVICE_TOKEN },
    { id: "env-2", name: "other", deviceToken: OTHER_DEVICE_TOKEN },
  ];
  client.responder = (request) =>
    request.method === "status.get" ? okReply(compatibleStatus()) : okReply({ worktrees: [] });
  client.localResponder = (request) =>
    request.method === "status.get" ? okReply(compatibleStatus()) : okReply({ worktrees: [] });
  const native = new NativeBackend({
    orcaUserDataPath: "/path/to/data",
    defaults: { timeoutMs, outputLimitBytes: 65_536 },
    dialConcurrency: SETTING,
    client,
    sendLocal: client.sendLocal,
    turns,
    answerSlots: new AnswerSlots(),
    pages: new OutputPageStore(),
  });
  const env = loadEnv({ variables: { MCP_TRANSPORT: "stdio", ORCA_MCP_TIER: "observe" } });
  const gate = new AuditedPolicyGate({
    turns,
    lookup: getClassificationLookup(),
    config: createPolicyConfig(env),
    router: new SurfaceBackendRouter({ cli: new FakeBackend(() => ({})), rpc: native }),
    audit: { record: async () => undefined },
  });
  const caller: GatedCaller = {
    gate,
    auth: stdioAuth("observe"),
    mode: "stdio",
    tool: "orca_run_read",
  };
  return { hops, client, caller };
}

/** Lets the loop run a few turns, without running any of the queue's hops. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Runs the queue's hops, and the hops they schedule, until none is left. */
async function runHops(hops: (() => void)[]): Promise<void> {
  await settle();
  for (let next = hops.shift(); next !== undefined; next = hops.shift()) {
    next();
    await settle();
  }
}

/** The reads sent to a target, by its device token. */
function readsOn(requests: readonly SentRequest[], deviceToken: string): number {
  return requests.filter(
    (request) =>
      request.method === "worktree.ps" &&
      (request.connection as { credential?: { deviceToken?: string } }).credential?.deviceToken ===
        deviceToken,
  ).length;
}

/** One read through the gate, as a tool makes it. */
function read(caller: GatedCaller, target: Target): Promise<CatalogCallOutcome> {
  return callCatalogOperation(caller, { target, operation: READ });
}

/** Checks each target's protocol once, so the reads that follow dial only their own request. */
async function checkTargets(world: ReturnType<typeof composition>): Promise<void> {
  const warmUps = [read(world.caller, HARNESS), read(world.caller, OTHER)];
  await runHops(world.hops);
  await Promise.all(warmUps);
}

describe("a paired call keeps its target's slot until its run closes", () => {
  it("dials no more calls on a target than the setting until a run closes", async () => {
    const world = composition();
    await checkTargets(world);
    const before = readsOn(world.client.requests, FAKE_DEVICE_TOKEN);

    const calls = Array.from({ length: 5 }, () => read(world.caller, HARNESS));
    await settle();
    const dialledWhileHeld = readsOn(world.client.requests, FAKE_DEVICE_TOKEN) - before;
    await runHops(world.hops);
    const outcomes = await Promise.all(calls);

    expect(dialledWhileHeld).toBe(SETTING);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(Array(5).fill("succeeded"));
    expect(readsOn(world.client.requests, FAKE_DEVICE_TOKEN) - before).toBe(5);
  });

  it("dials a call on another target while the first target's slots are all held", async () => {
    const world = composition();
    await checkTargets(world);
    const before = readsOn(world.client.requests, OTHER_DEVICE_TOKEN);

    const held = Array.from({ length: SETTING + 1 }, () => read(world.caller, HARNESS));
    const elsewhere = read(world.caller, OTHER);
    await settle();
    const dialledElsewhere = readsOn(world.client.requests, OTHER_DEVICE_TOKEN) - before;
    await runHops(world.hops);
    await Promise.all([...held, elsewhere]);

    expect(dialledElsewhere).toBe(1);
  });

  it("times out a call still waiting for a slot as before: nothing was sent", async () => {
    const world = composition(EXPIRING_TIMEOUT_MS);
    await checkTargets(world);
    const before = readsOn(world.client.requests, FAKE_DEVICE_TOKEN);

    const holding = Array.from({ length: SETTING }, () => read(world.caller, HARNESS));
    const waiting = await read(world.caller, HARNESS);
    const sentWhileWaiting = readsOn(world.client.requests, FAKE_DEVICE_TOKEN) - before;
    await runHops(world.hops);
    await Promise.all(holding);

    expect(waiting).toMatchObject({
      status: "failed",
      failure: { code: "timeout", serverNeverStarted: true, message: /was not sent/ },
    });
    expect(JSON.stringify(waiting)).not.toContain("Orca ran the call");
    expect(sentWhileWaiting).toBe(SETTING);
  });

  it("says a call cancelled while it waits for a slot was not sent", async () => {
    const world = composition();
    await checkTargets(world);
    const holding = Array.from({ length: SETTING }, () => read(world.caller, HARNESS));
    const cancel = new AbortController();

    const waiting = read({ ...world.caller, signal: cancel.signal }, HARNESS);
    await settle();
    cancel.abort();
    const outcome = await waiting;
    await runHops(world.hops);
    await Promise.all(holding);

    expect(outcome).toMatchObject({
      status: "failed",
      failure: { code: "cancelled", serverNeverStarted: true, message: /was not sent/ },
    });
  });

  it("says a local call that waits out its time for a slot was not sent", async () => {
    const world = composition(EXPIRING_TIMEOUT_MS);
    const local = createLocalTarget();
    const warmUp = read(world.caller, local);
    await runHops(world.hops);
    await warmUp;
    const holding = Array.from({ length: SETTING }, () => read(world.caller, local));

    const waiting = await read(world.caller, local);
    await runHops(world.hops);
    await Promise.all(holding);

    expect(waiting).toMatchObject({
      status: "failed",
      failure: { code: "timeout", serverNeverStarted: true },
    });
  });

  it("keeps a call whose request was sent and then timed out as it was: it may have taken effect", async () => {
    const world = composition(EXPIRING_TIMEOUT_MS);
    await checkTargets(world);
    world.client.responder = (request) =>
      request.method === "status.get" ? okReply(compatibleStatus()) : new Promise(() => {});

    const outcome = await read(world.caller, HARNESS);

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "timeout" } });
    expect(outcome.status === "failed" && outcome.failure.serverNeverStarted).toBeUndefined();
  });

  it("frees the slot once on every way out: answered, refused, failed, cancelled while waiting for a turn", async () => {
    const world = composition();
    await checkTargets(world);
    const answered = () => okReply({ worktrees: [] });
    const waysOut: {
      readonly answer: () => RuntimeRpcResponse<unknown>;
      readonly isCancelled?: boolean;
    }[] = [
      { answer: answered },
      { answer: () => failedReply("worktree_list_failed", "Refused.") },
      {
        answer: () => {
          throw new Error("socket closed");
        },
      },
      { answer: answered, isCancelled: true },
    ];
    const statuses: string[] = [];

    for (const wayOut of waysOut) {
      world.client.responder = (request) =>
        request.method === "status.get" ? okReply(compatibleStatus()) : wayOut.answer();
      const cancel = new AbortController();
      const outcome = read({ ...world.caller, signal: cancel.signal }, HARNESS);
      await settle();
      if (wayOut.isCancelled === true) {
        cancel.abort();
      }
      await runHops(world.hops);
      statuses.push((await outcome).status);
    }
    await runHops(world.hops);
    world.client.responder = (request) =>
      request.method === "status.get" ? okReply(compatibleStatus()) : answered();
    const before = readsOn(world.client.requests, FAKE_DEVICE_TOKEN);
    const afterwards = Array.from({ length: SETTING + 1 }, () => read(world.caller, HARNESS));
    await settle();
    const dialledAfter = readsOn(world.client.requests, FAKE_DEVICE_TOKEN) - before;
    await runHops(world.hops);
    await Promise.all(afterwards);

    expect(statuses).toEqual(["succeeded", "failed", "failed", "failed"]);
    // Every slot came back exactly once: the setting's worth of calls dialled at once, no more.
    expect(dialledAfter).toBe(SETTING);
  });
  it("keeps the local target's slot until the run closes too", async () => {
    const world = composition();
    const local = createLocalTarget();
    const warmUp = read(world.caller, local);
    await runHops(world.hops);
    await warmUp;
    const localReads = () =>
      world.client.localRequests.filter((request) => request.method === "worktree.ps").length;
    const before = localReads();

    const calls = Array.from({ length: SETTING + 2 }, () => read(world.caller, local));
    await settle();
    const dialledWhileHeld = localReads() - before;
    await runHops(world.hops);
    await Promise.all(calls);

    expect(dialledWhileHeld).toBe(SETTING);
    expect(localReads() - before).toBe(SETTING + 2);
  });
});
