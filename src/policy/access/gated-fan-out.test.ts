import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import {
  ConcurrencyLimiter,
  MIN_PROCESS_SLOTS,
  ProcessSlots,
} from "../../backend/_shared/concurrency-limiter.js";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { CliInvoker } from "../../backend/cli/cli-invocation.js";
import { RunningProcesses } from "../../backend/cli/process-groups.js";
import {
  type ProcessHost,
  type ProcessRunRequest,
  type ProcessRunResult,
  runProcess,
} from "../../backend/cli/process-runner.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { fanOutBoundMs } from "../../fleet/fan-out.js";
import type { Target } from "../../fleet/target.js";
import { EVERY_RUNTIME_SERVED } from "../../test-support/cli-fakes.js";
import {
  denied,
  FakePolicyGate,
  failed,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import { createPolicyConfig } from "../engine/policy-config.js";
import { AuditedPolicyGate } from "../engine/policy-gate.js";
import type { PolicyCall, PolicyExecution } from "../gate.js";
import type { CuratedOperation } from "./curated-operation.js";
import { callGated, type GatedCaller } from "./gated-call.js";
import { fanOutGated, fanOutGatedTask } from "./gated-fan-out.js";
import { checkTargetHealth, NOT_ASKED_MESSAGE } from "./operations/target-health.js";

const SHORT_TIMEOUT_MS = 20;
const OPERATION: CuratedOperation<{ n: number }> = {
  address: parseOperationAddress("cli:status"),
  positionals: [],
  flags: {},
  answer: z.object({ n: z.number() }),
};
const TARGETS = ["fast", "slow", "failing", "denied", "throwing"].map(pairedTarget);

/** Waits until the call's signal aborts, then answers `cancelled`, as the backend would. */
function answerWhenAborted(call: PolicyCall): Promise<PolicyExecution> {
  return new Promise((resolve) => {
    call.options?.signal?.addEventListener("abort", () => resolve(failed("cancelled")));
  });
}

/** A gate whose answer depends on the target's name. */
function mixedGate(): FakePolicyGate {
  return new FakePolicyGate((call) => {
    switch (call.target.name) {
      case "fast":
        return succeeded(call, { n: 1 });
      case "slow":
        return answerWhenAborted(call);
      case "failing":
        return failed("target_unreachable");
      case "denied":
        return denied("denied_by_pattern", "Denied by the operator.");
      default:
        throw new Error("unexpected failure with /path/to/secret");
    }
  });
}

describe("fanOutGated", () => {
  it("returns one outcome per target, in order, despite a slow, a failing, a denied and a throwing target", async () => {
    const gate = mixedGate();
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    const outcomes = await fanOutGated(caller, {
      targets: TARGETS,
      operation: OPERATION,
      timeoutMs: SHORT_TIMEOUT_MS,
    });

    expect(outcomes).toEqual([
      { status: "succeeded", target: "fast", answer: { n: 1 } },
      {
        status: "failed",
        target: "slow",
        failure: {
          code: "timeout",
          message: `The target did not answer within ${SHORT_TIMEOUT_MS} ms.`,
          operation: OPERATION.address,
          retryable: true,
        },
      },
      {
        status: "failed",
        target: "failing",
        failure: {
          code: "target_unreachable",
          message:
            "The target's Orca could not be reached; if the connection was lost during the call, it may have taken effect.",
          retryable: true,
        },
      },
      {
        status: "denied",
        target: "denied",
        operation: OPERATION.address,
        reason: "denied_by_pattern",
        message: "Denied by the operator.",
      },
      {
        status: "failed",
        target: "throwing",
        failure: {
          code: "internal",
          message: "The call to this target failed unexpectedly.",
          operation: OPERATION.address,
          retryable: false,
        },
      },
    ]);
  });

  it("cancels the slow target's call when its time is up", async () => {
    const gate = mixedGate();
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    await fanOutGated(caller, {
      targets: [pairedTarget("slow")],
      operation: OPERATION,
      timeoutMs: SHORT_TIMEOUT_MS,
    });

    expect(gate.calls[0]?.options?.signal?.aborted).toBe(true);
    expect(gate.calls[0]?.options?.timeoutMs).toBe(SHORT_TIMEOUT_MS);
  });

  it("passes the caller's own cancellation to every call", async () => {
    const gate = new FakePolicyGate(answerWhenAborted);
    const cancel = new AbortController();
    const caller = {
      gate,
      auth: stdioAuth(),
      mode: "stdio",
      tool: "test_tool",
      signal: cancel.signal,
    } as const;

    const pending = fanOutGated(caller, {
      targets: [pairedTarget("a"), pairedTarget("b")],
      operation: OPERATION,
      timeoutMs: 60_000,
    });
    cancel.abort();
    const outcomes = await pending;

    expect(outcomes.map((outcome) => outcome.status === "failed" && outcome.failure.code)).toEqual([
      "cancelled",
      "cancelled",
    ]);
  });

  it("passes the arguments to every call", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { n: 2 }));
    const operation = {
      ...OPERATION,
      flags: { limit: { kind: "value", pattern: /[0-9]+/ } },
    } as const;
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    await fanOutGated(caller, {
      targets: [pairedTarget("a"), pairedTarget("b")],
      operation,
      input: { flags: { limit: "7" } },
      timeoutMs: 1000,
    });

    expect(gate.calls.map((call) => call.args)).toEqual([
      { kind: "cli", positionals: [], flags: { limit: "7" } },
      { kind: "cli", positionals: [], flags: { limit: "7" } },
    ]);
  });
});

describe("fanOutGatedTask", () => {
  it("runs several calls per target under one timeout, cancelling both on a slow target", async () => {
    const gate = new FakePolicyGate((call) =>
      call.target.name === "slow" ? answerWhenAborted(call) : succeeded(call, { n: 3 }),
    );
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;
    const twoCalls = async (targetCaller: GatedCaller, target: Target) => {
      const request = { target, operation: OPERATION, timeoutMs: SHORT_TIMEOUT_MS };
      await callGated(targetCaller, request);
      return callGated(targetCaller, request);
    };

    const outcomes = await fanOutGatedTask(
      caller,
      { targets: [pairedTarget("fast"), pairedTarget("slow")], timeoutMs: SHORT_TIMEOUT_MS },
      twoCalls,
      OPERATION.address,
    );

    expect(outcomes[0]).toMatchObject({ status: "succeeded", answer: { n: 3 } });
    expect(outcomes[1]).toMatchObject({
      status: "failed",
      target: "slow",
      failure: { code: "timeout", operation: OPERATION.address, retryable: true },
    });
    expect(gate.calls.filter((call) => call.target.name === "fast")).toHaveLength(2);
  });
});

/** Per-target CLI slots of the real gates below (`ORCA_MCP_CLI_CONCURRENCY`). */
const REAL_CONCURRENCY = 4;

/**
 * The real gate at observe, over the real CLI backend and its real limiters, with processes run by
 * `run`.
 */
function realGateOver(
  run: (request: ProcessRunRequest) => Promise<ProcessRunResult>,
  timeoutMs: number,
): AuditedPolicyGate {
  const runner = new CliInvoker({
    executable: "orca",
    environment: {},
    workingDirectory: "/",
    limiter: new ConcurrencyLimiter(REAL_CONCURRENCY),
    longWaitLimiter: new ConcurrencyLimiter(REAL_CONCURRENCY - 1),
    runProcess: run,
  });
  const backend = new CliBackend({
    runner,
    actsOnThisMachine: () => false,
    defaults: { timeoutMs, outputLimitBytes: 65_536 },
    served: EVERY_RUNTIME_SERVED,
  });
  return new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "observe",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: new SurfaceBackendRouter({ cli: backend }),
    audit: { record: async () => undefined },
  });
}

describe("a health check through the real gate, invoker and runner when every process slot is held", () => {
  const TARGET_TIMEOUT_MS = 100;

  it("reports the target as not asked, never as unreachable", async () => {
    const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
    const releases = await Promise.all([
      slots.hold({ kind: "machine" }),
      slots.hold({ kind: "call" }),
      slots.hold({ kind: "call" }),
    ]);
    const host: ProcessHost = {
      platform: process.platform,
      running: new RunningProcesses({ on: () => undefined }),
      slots,
    };
    const gate = realGateOver((request) => runProcess(request, host), TARGET_TIMEOUT_MS);
    const caller = { gate, auth: stdioAuth("observe"), mode: "stdio", tool: "t" } as const;

    const checks = await checkTargetHealth(caller, {
      targets: [pairedTarget("queued")],
      timeoutMs: TARGET_TIMEOUT_MS,
      pinnedVersion: "1.4.302",
      concurrency: 1,
    });
    for (const release of releases) {
      release();
    }

    expect(checks).toEqual([
      { target: "queued", checked: false, reason: "not_asked", message: NOT_ASKED_MESSAGE },
    ]);
    expect(slots.inUse).toEqual({ machine: 0, call: 0, "long-wait": 0 });
  });
});

describe("a health check through the real gate and CLI backend when Orca says it sent nothing", () => {
  /** Orca's own answer for a paired runtime it could not reach: it says the request was not sent. */
  const UNREACHABLE_ENVELOPE = JSON.stringify({
    ok: false,
    error: {
      code: "remote_runtime_unavailable",
      message: "The paired runtime is not reachable.",
      data: { requestSent: false },
    },
  });

  it("reports the target as unreachable, never as not asked", async () => {
    const run = async (): Promise<ProcessRunResult> => ({
      outcome: "exited",
      exitCode: 1,
      stdout: UNREACHABLE_ENVELOPE,
      stderr: "",
    });
    const gate = realGateOver(run, 100);
    const caller = { gate, auth: stdioAuth("observe"), mode: "stdio", tool: "t" } as const;

    const [check] = await checkTargetHealth(caller, {
      targets: [pairedTarget("asleep")],
      timeoutMs: 100,
      pinnedVersion: "1.4.302",
      concurrency: 1,
    });

    expect(check).toMatchObject({
      target: "asleep",
      checked: true,
      health: { reachable: false, error: { code: "target_unreachable" } },
    });
  });
});

describe("fanOutGated over the real CLI backend: six targets, four hanging, concurrency four", () => {
  const TARGET_TIMEOUT_MS = 100;
  /** Room for timers and promise settling on a busy machine. */
  const SCHEDULING_SLACK_MS = 200;
  const CONCURRENCY = REAL_CONCURRENCY;
  const SIX_TARGETS = ["h1", "h2", "h3", "h4", "ok1", "ok2"].map(pairedTarget);

  /** A process that hangs on the `h…` targets until it is stopped, and answers on the others. */
  async function hangOrAnswer(request: ProcessRunRequest): Promise<ProcessRunResult> {
    if (!request.args.some((arg) => arg.startsWith("--environment=env-h"))) {
      return { outcome: "exited", exitCode: 0, stdout: '{"ok":true,"result":{"n":1}}', stderr: "" };
    }
    return new Promise((resolve) => {
      const stop = () => resolve({ outcome: "cancelled", exitCode: null, stdout: "", stderr: "" });
      request.signal?.addEventListener("abort", stop, { once: true });
      setTimeout(stop, request.timeoutMs);
    });
  }

  /** The real gate over the real CLI backend and its real limiter, at ORCA_MCP_CLI_CONCURRENCY 4. */
  function realGate(): AuditedPolicyGate {
    return realGateOver(hangOrAnswer, TARGET_TIMEOUT_MS);
  }

  it.each([
    ["every target at once", undefined],
    ["four targets at once", CONCURRENCY],
  ])(
    "answers both healthy targets and times out only the hanging four (%s)",
    async (_label, concurrency) => {
      const caller = {
        gate: realGate(),
        auth: stdioAuth("observe"),
        mode: "stdio",
        tool: "t",
      } as const;
      const scope = {
        targets: SIX_TARGETS,
        timeoutMs: TARGET_TIMEOUT_MS,
        ...(concurrency === undefined ? {} : { concurrency }),
      };
      const startedAt = Date.now();

      const outcomes = await fanOutGated(caller, { ...scope, operation: OPERATION });

      const elapsedMs = Date.now() - startedAt;
      expect(outcomes.map((outcome) => [outcome.target, outcome.status])).toEqual([
        ["h1", "failed"],
        ["h2", "failed"],
        ["h3", "failed"],
        ["h4", "failed"],
        ["ok1", "succeeded"],
        ["ok2", "succeeded"],
      ]);
      expect(elapsedMs).toBeLessThan(fanOutBoundMs(6, scope) + SCHEDULING_SLACK_MS);
    },
  );
});
