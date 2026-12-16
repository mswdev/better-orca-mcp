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
import { CHAT_REFERENCE, chatAgent, inventoryData } from "../../test-support/gate/agent-fakes.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import { StandInCli } from "../../test-support/processes/stand-in-cli.js";
import { OUTCOME_UNKNOWN_SENTENCE } from "../_shared/action-errors.js";
import { ORCA_AGENT_SEND_TOOL, ORCA_AGENT_SEND_TOOL_NAME } from "./orca-agent-send.js";

/**
 * A message through `orca_agent_send`, a tool that states what a failed action did (`effect`),
 * over the real gate, CLI backend, invoker, runner and process slots. The agent is found by two
 * reads the runner answers at once; only the send runs a process. A send this server never
 * started did nothing and may be retried; one whose process started and was stopped at its
 * timeout may have taken effect.
 */

/** The call's time: past the floor a process needs, short enough for a test. */
const CALL_TIMEOUT_MS = 1_500;
/** A test that starts a process and waits for its timeout gets this long. */
const TEST_TIMEOUT_MS = 15_000;
/** Slots of each target in these tests (`ORCA_MCP_CLI_CONCURRENCY`). */
const PER_TARGET = 4;
/** What the inventory reads print: Orca's envelope around each recorded answer. */
const READS = inventoryData([chatAgent()]);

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

/** Answers the inventory's reads at once, and runs the send with `send`. */
function runnerWith(send: (request: ProcessRunRequest) => Promise<ProcessRunResult>) {
  return async (request: ProcessRunRequest): Promise<ProcessRunResult> => {
    const command = request.args.join(" ");
    const read = Object.keys(READS).find((path) => command.includes(path));
    if (read === undefined) {
      return send(request);
    }
    const stdout = JSON.stringify({ ok: true, result: READS[read] });
    return { outcome: "exited", exitCode: 0, stdout, stderr: "" };
  };
}

/** Sends one message at the full tier, with the send's process run by `send`. */
function sendMessage(send: (request: ProcessRunRequest) => Promise<ProcessRunResult>) {
  const runner = new CliInvoker({
    executable: process.execPath,
    environment: { PATH: process.env.PATH ?? "" },
    workingDirectory: process.cwd(),
    limiter: new ConcurrencyLimiter(PER_TARGET),
    longWaitLimiter: new ConcurrencyLimiter(PER_TARGET - 1),
    runProcess: runnerWith(send),
  });
  const cli = new CliBackend({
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
    router: new SurfaceBackendRouter({ cli }),
    audit: { record: async () => undefined },
  });
  const setup = {
    tools: [ORCA_AGENT_SEND_TOOL],
    gate,
    targets: new FakeTargetRegistry([pairedTarget("alpha")]),
  };
  return callToolOnce(setup, ORCA_AGENT_SEND_TOOL_NAME, {
    target: "alpha",
    agent: CHAT_REFERENCE,
    message: "hello",
  });
}

describe("orca_agent_send when the send never started, and when it started", () => {
  it("says a send that waited out its time for a process slot did nothing and may be retried", async () => {
    const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
    const releases = await Promise.all([
      slots.hold({ kind: "machine" }),
      slots.hold({ kind: "call" }),
      slots.hold({ kind: "call" }),
    ]);

    const result = await sendMessage((request) => runProcess(request, hostOver(slots)));
    for (const release of releases) {
      release();
    }

    expect(errorOf(result)).toMatchObject({
      code: "timeout",
      effect: "none",
      retryable: true,
      message: expect.stringMatching(/did not run, so it can be retried/),
    });
    expect(String(errorOf(result).message)).not.toContain(OUTCOME_UNKNOWN_SENTENCE);
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted/);
  });

  it(
    "says a send whose process started and was stopped at its timeout may have taken effect",
    async () => {
      const standIn = new StandInCli();
      standIns.push(standIn);
      const host = hostOver(new ProcessSlots(MIN_PROCESS_SLOTS));

      const result = await sendMessage((request) =>
        runProcess({ ...request, args: standIn.argsFor("hold", "send") }, host),
      );

      expect(standIn.hasStarted("send")).toBe(true);
      expect(errorOf(result)).toMatchObject({
        code: "timeout",
        effect: "unknown",
        retryable: false,
        message: expect.stringContaining(OUTCOME_UNKNOWN_SENTENCE),
      });
      expect(String(errorOf(result).message)).not.toMatch(/did not run/);
    },
    TEST_TIMEOUT_MS,
  );
});
