import { afterEach, describe, expect, it } from "vitest";
import { AnswerSlots } from "../../backend/_shared/answer-slots.js";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import {
  ConcurrencyLimiter,
  MIN_PROCESS_SLOTS,
  ProcessSlots,
} from "../../backend/_shared/concurrency-limiter.js";
import { OutputPageStore } from "../../backend/_shared/output-pages.js";
import type { OrcaBackend } from "../../backend/backend.js";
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
import { OrcaBackendError } from "../../backend/errors.js";
import { NativeBackend } from "../../backend/native/backend/native-backend.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { createPairedTarget } from "../../fleet/target.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { clearSecretValues } from "../../redaction.js";
import { EVERY_RUNTIME_SERVED } from "../../test-support/cli-fakes.js";
import { FakeBackend, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import { FakeOrcaClient } from "../../test-support/native/fake-orca-client.js";
import { compatibleStatus, okReply } from "../../test-support/native/fake-replies.js";
import { StandInCli } from "../../test-support/processes/stand-in-cli.js";
import { OUTCOME_UNKNOWN_SENTENCE } from "../_shared/action-errors.js";
import { ORCA_RUN_WRITE_TOOL } from "./orca-run-write.js";

/**
 * `orca_run_write` over the real gate and backends, when a call runs out of time. A call this
 * server never started did not run and may be retried. A call that is not a read and whose
 * outcome is unknown (its process started, or its request was sent, and then it timed out) may
 * have taken effect: the error says to check before a retry and is not retryable, by the rule the
 * tools that act use. A read that timed out is told as before.
 */

/** The call's time: past the floor a process needs, short enough for a test. */
const CALL_TIMEOUT_MS = 1_500;
/** A test that starts a process and waits for its timeout gets this long. */
const TEST_TIMEOUT_MS = 15_000;
/** Slots of each target in these tests (`ORCA_MCP_CLI_CONCURRENCY`). */
const PER_TARGET = 4;
/** The paired target, as the fake client's saved pairing names it. */
const HARNESS = createPairedTarget({ name: "harness", environmentName: "harness" });
const CLI_WRITE = { target: "harness", operation: "cli:chat rename" };
const CLI_READ = { target: "harness", operation: "cli:agent list" };
const RPC_WRITE = {
  target: "harness",
  operation: "rpc:agent.send",
  params: { id: "chat-1", text: "hello" },
};

/** Stand-ins made by a test, removed after it. */
const standIns: StandInCli[] = [];

afterEach(() => {
  clearSecretValues();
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

/** A CLI backend whose processes are run by `run`. */
function cliBackend(run: (request: ProcessRunRequest) => Promise<ProcessRunResult>): CliBackend {
  const runner = new CliInvoker({
    executable: process.execPath,
    environment: { PATH: process.env.PATH ?? "" },
    workingDirectory: process.cwd(),
    limiter: new ConcurrencyLimiter(PER_TARGET),
    longWaitLimiter: new ConcurrencyLimiter(PER_TARGET - 1),
    runProcess: run,
  });
  return new CliBackend({
    runner,
    actsOnThisMachine: () => false,
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: 65_536 },
    served: EVERY_RUNTIME_SERVED,
  });
}

/** A native backend over a fake client that checks the protocol and never answers the call. */
function silentNativeBackend(turns: AnswerTurns): NativeBackend {
  const client = new FakeOrcaClient();
  client.responder = (request) =>
    request.method === "status.get" ? okReply(compatibleStatus()) : new Promise(() => {});
  return new NativeBackend({
    orcaUserDataPath: "/path/to/data",
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: 65_536 },
    dialConcurrency: PER_TARGET,
    client,
    sendLocal: client.sendLocal,
    turns,
    answerSlots: new AnswerSlots(),
    pages: new OutputPageStore(),
  });
}

/** Calls `orca_run_write` once at the full tier over the given backends. */
function runWrite(
  backends: { readonly cli?: OrcaBackend; readonly rpc?: OrcaBackend },
  args: Record<string, unknown>,
  turns = new AnswerTurns(),
) {
  const gate = new AuditedPolicyGate({
    turns,
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: new SurfaceBackendRouter({ cli: new FakeBackend(() => ({})), ...backends }),
    audit: { record: async () => undefined },
  });
  const setup = { tools: [ORCA_RUN_WRITE_TOOL], gate, targets: new FakeTargetRegistry([HARNESS]) };
  return callToolOnce(setup, "orca_run_write", args);
}

/** Runs each CLI process as a stand-in that never ends, so the call is stopped at its time. */
function holdingProcesses(): (request: ProcessRunRequest) => Promise<ProcessRunResult> {
  const standIn = new StandInCli();
  standIns.push(standIn);
  const host = hostOver(new ProcessSlots(MIN_PROCESS_SLOTS));
  return (request) => runProcess({ ...request, args: standIn.argsFor("hold", "call") }, host);
}

/** A secret value a call sends, which the gate removes from what it says about the call. */
const CALL_SECRET = "sentinel-secret-7c2d";
const SECRET_RPC_WRITE = {
  target: "harness",
  operation: "rpc:browser.setCredentials",
  params: { user: "u", pass: CALL_SECRET },
};

/** A backend that fails every call with this server's own error for a request it never sent. */
function notSendingBackend(isFlagged: boolean): FakeBackend {
  return new FakeBackend(() => {
    throw new OrcaBackendError({
      code: "timeout",
      message:
        "No slot to reach the runtime came in time: the call was not sent, so it can be retried.",
      orcaData: { effectsApplied: false, requestSent: false },
      ...(isFlagged ? { serverNeverStarted: true } : {}),
    });
  });
}

describe("orca_run_write when a call that sends a secret was never sent", () => {
  it("says only that it was not sent and may be retried", async () => {
    const result = await runWrite({ rpc: notSendingBackend(true) }, SECRET_RPC_WRITE);

    expect(errorOf(result)).toMatchObject({
      code: "timeout",
      retryable: true,
      message:
        "No slot to reach the runtime came in time: the call was not sent, so it can be retried.",
    });
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted|sentinel/);
  });

  it("without this server's own flag, says as before that it may have taken effect", async () => {
    const result = await runWrite({ rpc: notSendingBackend(false) }, SECRET_RPC_WRITE);

    expect(errorOf(result)).toMatchObject({
      code: "timeout",
      retryable: false,
      message: expect.stringContaining(OUTCOME_UNKNOWN_SENTENCE),
    });
  });
});

describe("orca_run_write when a call runs out of time", () => {
  it("says a write this server never started did not run and may be retried", async () => {
    const slots = new ProcessSlots(MIN_PROCESS_SLOTS);
    const releases = await Promise.all([
      slots.hold({ kind: "machine" }),
      slots.hold({ kind: "call" }),
      slots.hold({ kind: "call" }),
    ]);

    const result = await runWrite(
      { cli: cliBackend((request) => runProcess(request, hostOver(slots))) },
      CLI_WRITE,
    );
    for (const release of releases) {
      release();
    }

    expect(errorOf(result)).toMatchObject({
      code: "timeout",
      retryable: true,
      message: expect.stringMatching(/did not run, so it can be retried/),
    });
    expect(String(errorOf(result).message)).not.toContain(OUTCOME_UNKNOWN_SENTENCE);
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted/);
  });

  it(
    "says a write whose process started and was stopped at its time may have taken effect, not retryable",
    async () => {
      const result = await runWrite({ cli: cliBackend(holdingProcesses()) }, CLI_WRITE);

      expect(errorOf(result)).toMatchObject({
        code: "timeout",
        retryable: false,
        message: `The Orca CLI did not finish in time. ${OUTCOME_UNKNOWN_SENTENCE}`,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "tells a read whose process started and was stopped at its time as before: retryable",
    async () => {
      const result = await runWrite({ cli: cliBackend(holdingProcesses()) }, CLI_READ);

      expect(errorOf(result)).toMatchObject({
        code: "timeout",
        retryable: true,
        message: "The Orca CLI did not finish in time.",
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "says a paired rpc: write whose request was sent and then timed out may have taken effect",
    async () => {
      const turns = new AnswerTurns();

      const result = await runWrite({ rpc: silentNativeBackend(turns) }, RPC_WRITE, turns);

      expect(errorOf(result)).toMatchObject({
        code: "timeout",
        retryable: false,
        message: expect.stringContaining(OUTCOME_UNKNOWN_SENTENCE),
      });
      expect(String(errorOf(result).message)).not.toMatch(/not sent|did not run/);
    },
    TEST_TIMEOUT_MS,
  );
});
