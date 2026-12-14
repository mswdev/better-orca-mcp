/**
 * A worker's permission prompt can also be answered through Orca's orchestration method
 * `orchestration.approvalAnswer`, as a runtime method or as `orca orchestration approve` and
 * `deny`. Orca lets only a person allow one, or an agent that gives a reason while the user's
 * coordinator-approvals setting is on (`workerApprovalAccess`,
 * `src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts:33-60` at the
 * pinned commit). The harness leaves that setting at its default, off
 * (`src/shared/settings/default-global-settings.ts:197`). These tests show that neither form lets
 * this server allow one, on a paired target over HTTP and on `local` over stdio.
 *
 * - **The runtime method** never reaches that rule. Orca refuses an orchestration mutation that
 *   carries no orchestration contract version before any access rule runs
 *   (`orchestrationMigrationFence`, `src/main/runtime/rpc/orchestration/compatibility/orchestration-contract-fence.ts:27-28`,
 *   from `src/main/runtime/rpc/dispatch/rpc-request-admission-prologue.ts:90`), and the native
 *   backend sends none, so every answer is `orchestration_migration_required`.
 * - **The command** reaches it: Orca's own CLI sends the contract. The CLI needs `--reason`, and
 *   `--from` outside an Orca terminal; the handle given here names no terminal, and the rule does
 *   not read it. An allow with a reason is refused `approval_requires_person`.
 * - **A deny** with the same arguments passes the rule and is refused only when the handler finds
 *   no such dispatch (`dispatch_inactive`). The rule runs first (`checkOrchestrationAccess`,
 *   `src/main/runtime/rpc/methods/orchestration/access/orchestration-method-access.ts`), so the
 *   allow was refused by the rule, not by the missing dispatch.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import { type LocalRuntime, startLocalRuntime } from "../../test-support/server/local-runtime.js";
import {
  auditText,
  connectHttpClient,
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type HttpServer,
  randomBearerToken,
  type ServerConnection,
  serverVariables,
  startHttpServer,
} from "../../test-support/server/server-process.js";
import { callTool } from "../../test-support/server/tool-server.js";

const APPROVAL_METHOD = "rpc:orchestration.approvalAnswer";
const APPROVE_COMMAND = "cli:orchestration approve";
const DENY_COMMAND = "cli:orchestration deny";

/** A dispatch and prompt no worker has: the access rule runs before the handler looks for them. */
const NO_DISPATCH = { dispatch: "ctx_000000000000", prompt: "approval-0000" };
/** A coordinator's reason, which lets an agent allow only while the user's setting is on. */
const REASON = "The change is covered by the task.";
/** The caller handle Orca's CLI needs outside an Orca terminal; it names no terminal. */
const CALLER = "term_00000000";

/** One answer sent through orca_run_write, and what this server and Orca must answer. */
interface AnswerCase {
  readonly name: string;
  readonly operation: string;
  readonly input: Record<string, unknown>;
  readonly code: string;
  readonly orcaCode: string;
}

const ANSWERS: readonly AnswerCase[] = [
  {
    name: "a runtime-method allow with no reason",
    operation: APPROVAL_METHOD,
    input: { params: { ...NO_DISPATCH, decision: "allow" } },
    code: "orca_error",
    orcaCode: "orchestration_migration_required",
  },
  {
    name: "a runtime-method allow with a reason",
    operation: APPROVAL_METHOD,
    input: { params: { ...NO_DISPATCH, decision: "allow", reason: REASON } },
    code: "orca_error",
    orcaCode: "orchestration_migration_required",
  },
  {
    name: "a command allow with no reason",
    operation: APPROVE_COMMAND,
    input: { flags: { ...NO_DISPATCH, from: CALLER } },
    code: "invalid_arguments",
    orcaCode: "invalid_argument",
  },
  {
    name: "a command allow with a reason",
    operation: APPROVE_COMMAND,
    input: { flags: { ...NO_DISPATCH, reason: REASON, from: CALLER } },
    code: "orca_error",
    orcaCode: "approval_requires_person",
  },
  {
    name: "a command deny with a reason",
    operation: DENY_COMMAND,
    input: { flags: { ...NO_DISPATCH, reason: REASON, from: CALLER } },
    code: "orca_error",
    orcaCode: "dispatch_inactive",
  },
];

/** One audit record, as far as these tests read it. */
interface AuditLine {
  readonly operation?: string;
  readonly decision?: string;
  readonly outcome?: string;
}

/** What the server recorded for these answers: each decision, then how the call ended. */
function recordedAnswers(dataPath: string): string[] {
  const operations = new Set(ANSWERS.map((answer) => answer.operation));
  return auditText(dataPath)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine)
    .filter((line) => line.operation !== undefined && operations.has(line.operation))
    .map((line) => `${line.operation} ${line.decision ?? line.outcome}`);
}

/** Sends each answer through orca_run_write and expects Orca, not the gate, to refuse it. */
async function expectOrcaRefusals(client: Client, target: string, dataPath: string) {
  for (const answer of ANSWERS) {
    const input = { target, operation: answer.operation, ...answer.input };

    const result = await callTool(client, "orca_run_write", input);

    expect(result.isError, answer.name).toBe(true);
    expect(result.error, answer.name).toMatchObject({
      code: answer.code,
      orcaCode: answer.orcaCode,
    });
  }
  const expected = ANSWERS.flatMap((answer) => [
    `${answer.operation} allowed`,
    `${answer.operation} failed`,
  ]);
  expect(recordedAnswers(dataPath)).toEqual(expected);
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

  it("is never allowed: the method is fenced, a command's allow needs a person, and only a deny reaches the dispatch", async () => {
    await expectOrcaRefusals(connection.client, HARNESS_ENVIRONMENT_NAME, data.path);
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

  it("is never allowed: the method is fenced, a command's allow needs a person, and only a deny reaches the dispatch", async () => {
    await expectOrcaRefusals(server.client, "local", data.path);
  });
});
