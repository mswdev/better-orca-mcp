/**
 * A worker's permission prompt can also be answered through Orca's orchestration method
 * `orchestration.approvalAnswer`, as a runtime method or as `orca orchestration approve` and
 * `deny`. This server allows an approval only through `orca_agent_respond`, which shows it and
 * checks it first. These tests show that neither form lets this server allow one, on a paired
 * target over HTTP and on `local` over stdio, and that a deny still reaches Orca.
 *
 * - **The runtime method** is refused by this server's gate in every tier
 *   (`RPC_REFUSED_METHODS`): an approval is allowed only through `orca_agent_respond`, which shows
 *   it first. The audit records one denial and nothing is sent. Were it sent, Orca would refuse it
 *   too: an orchestration mutation that carries no orchestration contract version is refused
 *   before any access rule runs (`orchestrationMigrationFence`,
 *   `src/main/runtime/rpc/orchestration/compatibility/orchestration-contract-fence.ts:27-28`).
 * - **The command's allow** is refused by the gate in every tier too
 *   (`BACKEND_REFUSED_COMMAND_ROWS`), with or without a reason: one audited denial, and nothing
 *   is sent. Were it sent, Orca would refuse it as well while the user's coordinator-approvals
 *   setting is off, its default (`workerApprovalAccess`,
 *   `src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts:33-60`;
 *   `src/shared/settings/default-global-settings.ts:197`).
 * - **A deny** runs: Orca's own CLI sends the contract, and needs `--reason`, and `--from` outside
 *   an Orca terminal; the handle given here names no terminal. Orca's access rule lets a deny
 *   through (`checkOrchestrationAccess`,
 *   `src/main/runtime/rpc/methods/orchestration/access/orchestration-method-access.ts`), and the
 *   handler refuses it only because no such dispatch exists (`dispatch_inactive`).
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GATED_FAILURE_WORDS } from "../../policy/access/gated-call.js";
import { UNTRUSTED_EXPLANATION_SENTENCE } from "../../policy/access/untrusted-text.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import { type LocalRuntime, startLocalRuntime } from "../../test-support/server/local-runtime.js";
import {
  connectHttpClient,
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type HttpServer,
  randomBearerToken,
  type ServerConnection,
  serverVariables,
  settledAuditText,
  startHttpServer,
} from "../../test-support/server/server-process.js";
import { callTool } from "../../test-support/server/tool-server.js";
import { EARLIER_STEPS_SENTENCE } from "../_shared/action-errors.js";

const APPROVAL_METHOD = "rpc:orchestration.approvalAnswer";
const APPROVE_COMMAND = "cli:orchestration approve";
const DENY_COMMAND = "cli:orchestration deny";

/** A dispatch and prompt no worker has: the access rule runs before the handler looks for them. */
const NO_DISPATCH = { dispatch: "ctx_000000000000", prompt: "approval-0000" };
/** A coordinator's reason, which lets an agent allow only while the user's setting is on. */
const REASON = "The change is covered by the task.";
/** The caller handle Orca's CLI needs outside an Orca terminal; it names no terminal. */
const CALLER = "term_00000000";

/** How an answer ends in the audit: refused by the gate, or sent and refused by Orca. */
type AnswerRecord = "refused by the gate" | "refused by Orca";

/** One answer sent through orca_run_write, and what this server and Orca must answer. */
interface AnswerCase {
  readonly name: string;
  readonly operation: string;
  readonly input: Record<string, unknown>;
  /** The tool error's fields that matter: the gate's reason, or Orca's code. */
  readonly error: Record<string, unknown>;
  readonly record: AnswerRecord;
}

/** The gate's refusal of a method or command refused outright. */
const GATE_REFUSAL = { code: "policy_denied", reason: "arguments_refused" };

/** The audit lines each kind of answer leaves, in order. */
const AUDIT_LINES: Readonly<Record<AnswerRecord, readonly string[]>> = {
  "refused by the gate": ["denied"],
  "refused by Orca": ["allowed", "failed"],
};

const ANSWERS: readonly AnswerCase[] = [
  {
    name: "a runtime-method allow with no reason",
    operation: APPROVAL_METHOD,
    input: { params: { ...NO_DISPATCH, decision: "allow" } },
    error: GATE_REFUSAL,
    record: "refused by the gate",
  },
  {
    name: "a runtime-method allow with a reason",
    operation: APPROVAL_METHOD,
    input: { params: { ...NO_DISPATCH, decision: "allow", reason: REASON } },
    error: GATE_REFUSAL,
    record: "refused by the gate",
  },
  {
    name: "a command allow with no reason",
    operation: APPROVE_COMMAND,
    input: { flags: { ...NO_DISPATCH, from: CALLER } },
    error: GATE_REFUSAL,
    record: "refused by the gate",
  },
  {
    name: "a command allow with a reason",
    operation: APPROVE_COMMAND,
    input: { flags: { ...NO_DISPATCH, reason: REASON, from: CALLER } },
    error: GATE_REFUSAL,
    record: "refused by the gate",
  },
  {
    name: "a command deny with a reason",
    operation: DENY_COMMAND,
    input: { flags: { ...NO_DISPATCH, reason: REASON, from: CALLER } },
    error: {
      code: "orca_error",
      orcaCode: "dispatch_inactive",
      message: `${GATED_FAILURE_WORDS.orca_error} ${EARLIER_STEPS_SENTENCE} ${UNTRUSTED_EXPLANATION_SENTENCE}`,
      untrusted: { message: expect.any(String) },
    },
    record: "refused by Orca",
  },
];

/** One audit record, as far as these tests read it. */
interface AuditLine {
  readonly operation?: string;
  readonly decision?: string;
  readonly outcome?: string;
}

/**
 * What the server recorded for these answers: each decision, then how the call ended, once every
 * allowed call's outcome is in the file.
 */
async function recordedAnswers(dataPath: string): Promise<string[]> {
  const operations = new Set(ANSWERS.map((answer) => answer.operation));
  return (await settledAuditText(dataPath))
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine)
    .filter((line) => line.operation !== undefined && operations.has(line.operation))
    .map((line) => `${line.operation} ${line.decision ?? line.outcome}`);
}

/** Sends each answer through orca_run_write and expects the gate or Orca to refuse it, as listed. */
async function expectRefusals(client: Client, target: string, dataPath: string) {
  for (const answer of ANSWERS) {
    const input = { target, operation: answer.operation, ...answer.input };

    const result = await callTool(client, "orca_run_write", input);

    expect(result.isError, answer.name).toBe(true);
    expect(result.error, answer.name).toMatchObject(answer.error);
    if (answer.record === "refused by the gate") {
      expect(result.error, answer.name).not.toHaveProperty("orcaCode");
      expect(String(result.error.message), answer.name).toContain(
        "only through orca_agent_respond",
      );
    }
  }
  const expected = ANSWERS.flatMap((answer) =>
    AUDIT_LINES[answer.record].map((line) => `${answer.operation} ${line}`),
  );
  expect(await recordedAnswers(dataPath)).toEqual(expected);
}

beforeAll(() => assertInsideRunner());

describe("a worker's approval answered on the paired target, over HTTP at the full tier", () => {
  const token = randomBearerToken();
  let data: DataDirectory;
  let http: HttpServer;
  let connection: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    const variables = { MCP_HTTP_BEARER_TOKEN: token, ORCA_MCP_TIER: "full" };
    http = await startHttpServer(serverVariables(data.path, variables));
    connection = await connectHttpClient(http.url, token);
  });

  afterAll(async () => {
    await connection?.close();
    await http?.stop();
    data?.remove();
  });

  it("is never allowed: the gate refuses the method and the command's allow, and only a deny reaches the dispatch", async () => {
    await expectRefusals(connection.client, HARNESS_ENVIRONMENT_NAME, data.path);
  });
});

describe("a worker's approval answered on local, over stdio at the full tier", () => {
  let runtime: LocalRuntime;
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    runtime = await startLocalRuntime();
    data = freshDataDirectory();
    const variables = { ORCA_MCP_TIER: "full", ORCA_USER_DATA_PATH: runtime.userDataPath };
    server = await connectStdioServer(serverVariables(data.path, variables));
  });

  afterAll(async () => {
    await server?.close();
    data?.remove();
    await runtime?.stop();
  });

  it("is never allowed: the gate refuses the method and the command's allow, and only a deny reaches the dispatch", async () => {
    await expectRefusals(server.client, "local", data.path);
  });
});
