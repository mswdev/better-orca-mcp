import { afterEach, describe, expect, it } from "vitest";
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
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { EVERY_RUNTIME_SERVED } from "../../test-support/cli-fakes.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import { StandInCli } from "../../test-support/processes/stand-in-cli.js";
import { ORCA_RUN_WRITE_TOOL } from "./orca-run-write.js";

/**
 * A write through `orca_run_write`, over the real gate, CLI backend, invoker, runner and process
 * slots: one this server never started says it did not run and may be retried; one whose process
 * started and was stopped at its timeout never says so. (The acting tools, which state an
 * effect, are tested both ways in `agent-messaging/never-started-send.test.ts`.)
 */

/** The call's time: past the floor a process needs, short enough for a test. */
const CALL_TIMEOUT_MS = 1_500;
/** A test that starts a process and waits for its timeout gets this long. */
const TEST_TIMEOUT_MS = 15_000;
/** Slots of each target in these tests (`ORCA_MCP_CLI_CONCURRENCY`). */
const PER_TARGET = 4;
const WRITE = { target: "alpha", operation: "cli:chat rename" };

/** Stand-ins made by a test, removed after it. */
const standIns: StandInCli[] = [];

afterEach(() => {
  for (const standIn of standIns.splice(0)) {
    standIn.remove();
  }
});

/** A process host over the given pool. */
function hostOver(slots: ProcessSlots): ProcessHost {
  return {
    platform: process.platform,
    running: new RunningProcesses({ on: () => undefined }),
    slots,
  };
}

/** Calls the write once at full, with processes run by `run`. */
function callWrite(run: (request: ProcessRunRequest) => Promise<ProcessRunResult>) {
  const runner = new CliInvoker({
    executable: process.execPath,
    environment: { PATH: process.env.PATH ?? "" },
    workingDirectory: process.cwd(),
    limiter: new ConcurrencyLimiter(PER_TARGET),
    longWaitLimiter: new ConcurrencyLimiter(PER_TARGET - 1),
    runProcess: run,
  });
  const backend = new CliBackend({
    runner,
    actsOnThisMachine: () => false,
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: 65_536 },
    served: EVERY_RUNTIME_SERVED,
  });
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: new SurfaceBackendRouter({ cli: backend }),
    audit: { record: async () => undefined },
  });
  const setup = {
    tools: [ORCA_RUN_WRITE_TOOL],
    gate,
    targets: new FakeTargetRegistry([pairedTarget("alpha")]),
    variables: { ORCA_MCP_TIER: "full" },
    tier: "full" as const,
  };
  return callToolOnce(setup, "orca_run_write", WRITE);
}

describe("a write this server never started", () => {
  it("says it did not run and may be retried when every process slot is held", async () => {
    const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
    const releases = await Promise.all([
      slots.hold("machine"),
      slots.hold("call"),
      slots.hold("call"),
    ]);

    const result = await callWrite((request) => runProcess(request, hostOver(slots)));
    for (const release of releases) {
      release();
    }

    expect(errorOf(result)).toMatchObject({
      code: "timeout",
      retryable: true,
      message: expect.stringMatching(/did not run, so it can be retried/),
    });
    expect(String(errorOf(result).message)).not.toMatch(/may have taken effect/);
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted/);
  });

  it(
    "never says a write whose process started and was stopped at its timeout did not run",
    async () => {
      const standIn = new StandInCli();
      standIns.push(standIn);
      const host = hostOver(new ProcessSlots(MIN_PROCESS_SLOTS));
      const holdForever = (request: ProcessRunRequest) =>
        runProcess({ ...request, args: standIn.argsFor("hold", "write") }, host);

      const result = await callWrite(holdForever);

      expect(standIn.hasStarted("write")).toBe(true);
      expect(errorOf(result)).toMatchObject({ code: "timeout" });
      expect(String(errorOf(result).message)).not.toMatch(/did not run|not sent/);
    },
    TEST_TIMEOUT_MS,
  );
});
