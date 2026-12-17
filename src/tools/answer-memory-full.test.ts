import { afterEach, describe, expect, it } from "vitest";
import { AnswerBudget, NEVER_REFUSED_CHARACTERS } from "../backend/_shared/answer-budget.js";
import { ANSWER_MEMORY_FULL_MESSAGE } from "../backend/_shared/answer-limits.js";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import { ConcurrencyLimiter } from "../backend/_shared/concurrency-limiter.js";
import type { OrcaBackend } from "../backend/backend.js";
import { SurfaceBackendRouter } from "../backend/backend-router.js";
import { CliInvoker } from "../backend/cli/cli-invocation.js";
import type { ProcessRunRequest, ProcessRunResult } from "../backend/cli/process-runner.js";
import { CliBackend } from "../backend/cli/routed/cli-backend.js";
import { NativeBackend } from "../backend/native/backend/native-backend.js";
import { getClassificationLookup } from "../catalog/classification-lookup.js";
import { createPolicyConfig } from "../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../policy/engine/policy-gate.js";
import { clearSecretValues } from "../redaction.js";
import { EVERY_RUNTIME_SERVED } from "../test-support/cli-fakes.js";
import { CHAT_REFERENCE, chatAgent, inventoryData } from "../test-support/gate/agent-fakes.js";
import { FakeBackend, FakeTargetRegistry, pairedTarget } from "../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../test-support/gate/tool-client.js";
import { FAKE_DEVICE_TOKEN, FakeOrcaClient } from "../test-support/native/fake-orca-client.js";
import { compatibleStatus, okReply } from "../test-support/native/fake-replies.js";
import { OUTCOME_UNKNOWN_SENTENCE } from "./_shared/action-errors.js";
import {
  ORCA_AGENT_SEND_TOOL,
  ORCA_AGENT_SEND_TOOL_NAME,
} from "./agent-messaging/orca-agent-send.js";
import { ORCA_RUN_WRITE_TOOL, ORCA_RUN_WRITE_TOOL_NAME } from "./catalog/orca-run-write.js";

/**
 * An answer the server's budget for answer text refused, as a client sees it through a tool that
 * acts (`orca_agent_send`, over the CLI backend) and through `orca_run_write` (over the native
 * backend): `internal`, never retryable, saying Orca ran the call and that a change has taken
 * effect, and never that the call did not run. Each runs over the real gate with a budget so
 * small that the action's answer is refused, while the small answers around it are read.
 */

/** A budget whose half for one target is the never-refused size: a larger answer is refused. */
const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;
/** An answer just past what the small budget lets one target hold. */
const LARGE_RESULT = { text: "x".repeat(NEVER_REFUSED_CHARACTERS) };
const CALL_TIMEOUT_MS = 5_000;
const TARGET = "alpha";
/** A method the catalog classes `write`. */
const WRITE_METHOD = "repo.hooks";
/** What the inventory reads print: Orca's envelope around each recorded answer. */
const READS = inventoryData([chatAgent()]);

afterEach(() => clearSecretValues());

/** A gate over this backend, at the full tier. */
function gateOver(router: SurfaceBackendRouter): AuditedPolicyGate {
  return new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router,
    audit: { record: async () => undefined },
  });
}

/** Answers the inventory's reads, and prints a large answer for the send. */
async function printing(request: ProcessRunRequest): Promise<ProcessRunResult> {
  const command = request.args.join(" ");
  const read = Object.keys(READS).find((path) => command.includes(path));
  const result = read === undefined ? LARGE_RESULT : READS[read];
  return {
    outcome: "exited",
    exitCode: 0,
    stdout: JSON.stringify({ ok: true, result }),
    stderr: "",
  };
}

/** A CLI backend whose send's answer the small budget refuses. */
function cliBackend(): OrcaBackend {
  const runner = new CliInvoker({
    executable: process.execPath,
    environment: { PATH: process.env.PATH ?? "" },
    workingDirectory: process.cwd(),
    limiter: new ConcurrencyLimiter(2),
    longWaitLimiter: new ConcurrencyLimiter(1),
    runProcess: printing,
    answerBudget: new AnswerBudget(SMALL_BUDGET),
  });
  return new CliBackend({
    runner,
    actsOnThisMachine: () => false,
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: 65_536 },
    served: EVERY_RUNTIME_SERVED,
  });
}

/** A native backend whose write method's answer the small budget refuses. */
function nativeBackend(): OrcaBackend {
  const client = new FakeOrcaClient();
  client.environments = [{ id: "env-1", name: `env-${TARGET}`, deviceToken: FAKE_DEVICE_TOKEN }];
  client.responder = (request) =>
    request.method === "status.get" ? okReply(compatibleStatus()) : okReply(LARGE_RESULT);
  return new NativeBackend({
    orcaUserDataPath: "/path/to/data",
    defaults: { timeoutMs: CALL_TIMEOUT_MS, outputLimitBytes: 65_536 },
    dialConcurrency: 2,
    client,
    answerBudget: new AnswerBudget(SMALL_BUDGET),
  });
}

/** What every refusal says, whichever tool and backend. */
function expectDropped(error: Record<string, unknown>): void {
  expect(error).toMatchObject({ code: "internal", retryable: false });
  expect(error.message).toEqual(expect.stringContaining(ANSWER_MEMORY_FULL_MESSAGE));
  expect(error.message).toEqual(expect.stringContaining(OUTCOME_UNKNOWN_SENTENCE));
  expect(String(error.message)).not.toMatch(/did not run|can be retried/);
  expect(JSON.stringify(error)).not.toMatch(/serverNeverStarted/);
}

describe("an answer the server's budget for answer text dropped", () => {
  it("is an action of unknown effect through orca_agent_send, never retryable", async () => {
    const setup = {
      tools: [ORCA_AGENT_SEND_TOOL],
      gate: gateOver(new SurfaceBackendRouter({ cli: cliBackend() })),
      targets: new FakeTargetRegistry([pairedTarget(TARGET)]),
    };

    const result = await callToolOnce(setup, ORCA_AGENT_SEND_TOOL_NAME, {
      target: TARGET,
      agent: CHAT_REFERENCE,
      message: "hello",
    });

    expectDropped(errorOf(result));
    expect(errorOf(result)).toMatchObject({ effect: "unknown" });
  });

  it("says the write ran and may have taken effect through orca_run_write", async () => {
    const setup = {
      tools: [ORCA_RUN_WRITE_TOOL],
      gate: gateOver(
        new SurfaceBackendRouter({ cli: new FakeBackend(() => ({})), rpc: nativeBackend() }),
      ),
      targets: new FakeTargetRegistry([pairedTarget(TARGET)]),
    };

    const result = await callToolOnce(setup, ORCA_RUN_WRITE_TOOL_NAME, {
      target: TARGET,
      operation: `rpc:${WRITE_METHOD}`,
      params: {},
    });

    expectDropped(errorOf(result));
  });
});
