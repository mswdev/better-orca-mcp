import { afterAll, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { ConcurrencyLimiter } from "../../backend/_shared/concurrency-limiter.js";
import type { BackendResult, BackendRouter, OrcaBackend } from "../../backend/backend.js";
import { CliInvoker } from "../../backend/cli/cli-invocation.js";
import { longWaitSlotsFor } from "../../backend/cli/long-waits.js";
import type { ProcessRunner } from "../../backend/cli/process-runner.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import type { BackendRequest } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { TRUNCATION_MARKER } from "../../policy/access/untrusted-text.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier } from "../../policy/tier.js";
import { EVERY_RUNTIME_SERVED } from "../../test-support/cli-fakes.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import { ORCA_RUN_READ_TOOL } from "../catalog/orca-run-read.js";
import { ORCA_RUN_WRITE_TOOL } from "../catalog/orca-run-write.js";
import { ORCA_RUN_PAGE_TOOL } from "../catalog/run-page/orca-run-page.js";
import { createOrcaExecuteTool } from "../execute/orca-execute.js";
import { ORCA_SESSION_SEARCH_TOOL } from "./orca-session-search.js";

/**
 * Orca's own timing of a search (`durationMs`) reaches no client, whichever way the answer
 * travels: through the real CLI invoker and CLI backend behind the real gate, over a process
 * that prints a fixed Orca answer. The drop happens once, in the backend, before redaction and
 * before the run tools cut a long answer into pages.
 */

/** Real script workers start in tens of milliseconds; a whole script test gets this long. */
const TEST_TIMEOUT_MS = 30_000;
const DEFAULTS = { timeoutMs: 30_000, outputLimitBytes: 65_536 };
/** A search answer as Orca prints it, with its timing figure. */
const SEARCH_ANSWER = {
  kind: "results",
  hits: [],
  page: { cursor: null, hasMore: false },
  generation: 1,
  truncated: { candidates: false, query: false, snippets: 0, freshness: false },
  durationMs: 4.25,
};
/** The same answer as a client may see it. */
const { durationMs: _timing, ...WITHOUT_TIMING } = SEARCH_ANSWER;

/** A process that prints Orca's success envelope around an answer, and exits. */
function printing(answer: unknown): ProcessRunner {
  const stdout = JSON.stringify({ id: "1", ok: true, result: answer, _meta: { runtimeId: "r-1" } });
  return async () => ({ outcome: "exited", exitCode: 0, stdout, stderr: "" });
}

/** The real CLI backend over the real invoker, with a process that prints the answer. */
function cliBackend(answer: unknown): CliBackend {
  const runner = new CliInvoker({
    executable: "/path/to/orca-ide",
    environment: { PATH: "/usr/bin" },
    workingDirectory: "/",
    limiter: new ConcurrencyLimiter(2),
    longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(2)),
    runProcess: printing(answer),
  });
  return new CliBackend({
    runner,
    actsOnThisMachine: () => false,
    defaults: DEFAULTS,
    served: EVERY_RUNTIME_SERVED,
  });
}

/** A router to one backend that keeps every result it hands back. */
class RecordingRouter implements BackendRouter {
  /** Every result's data, in order. */
  readonly data: unknown[] = [];

  constructor(private readonly backend: OrcaBackend) {}

  async route(): Promise<OrcaBackend> {
    const call = async (request: BackendRequest): Promise<BackendResult> => {
      const result = await this.backend.call(request);
      this.data.push(result.data);
      return result;
    };
    return { kind: this.backend.kind, call };
  }
}

const opened: ToolClient[] = [];

afterAll(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** A client at a tier, with every route to a search, over the recording router. */
async function connect(
  tier: Tier,
  answer: unknown,
  variables: Readonly<Record<string, string>> = {},
) {
  const router = new RecordingRouter(cliBackend(answer));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router,
    audit: { record: async (_event: AuditEvent) => undefined },
  });
  const connection = await connectToolClient({
    tools: [
      ORCA_RUN_READ_TOOL,
      ORCA_RUN_WRITE_TOOL,
      ORCA_RUN_PAGE_TOOL,
      ORCA_SESSION_SEARCH_TOOL,
      createOrcaExecuteTool(),
    ],
    gate,
    targets: new FakeTargetRegistry([pairedTarget("alpha")]),
    tier,
    variables,
  });
  opened.push(connection);
  return { client: connection.client, router };
}

/** Calls a run tool; returns the answer the client sees. */
async function run(client: ToolClient["client"], tool: string, flags: Record<string, unknown>) {
  const result = await client.callTool({
    name: tool,
    arguments: { target: "alpha", operation: "cli:search", flags },
  });
  return (result.structuredContent as { untrusted: unknown }).untrusted;
}

describe("Orca's timing figure of a search", () => {
  it("never reaches a client through orca_run_read", async () => {
    const { client, router } = await connect("observe", SEARCH_ANSWER);

    const seen = await run(client, "orca_run_read", { query: "probe", scope: "conversation" });

    expect(seen).toEqual(WITHOUT_TIMING);
    expect(router.data).toEqual([WITHOUT_TIMING]);
  });

  it("never reaches a client through orca_run_write", async () => {
    const { client, router } = await connect("full", SEARCH_ANSWER);

    const seen = await run(client, "orca_run_write", { query: "probe", scope: "all" });

    expect(seen).toEqual(WITHOUT_TIMING);
    expect(router.data).toEqual([WITHOUT_TIMING]);
  });

  it(
    "never reaches a script's orca.run",
    async () => {
      const { client, router } = await connect("observe", SEARCH_ANSWER);
      const script = `return await orca.run("alpha", "cli:search", { flags: { query: "probe", scope: "conversation" } });`;

      const result = await client.callTool({ name: "orca_execute", arguments: { script } });

      const output = result.structuredContent as { untrusted: { result: unknown } };
      expect(output.untrusted.result).toEqual(WITHOUT_TIMING);
      expect(router.data).toEqual([WITHOUT_TIMING]);
    },
    TEST_TIMEOUT_MS,
  );

  it("never reaches orca_session_search", async () => {
    const { client, router } = await connect("observe", SEARCH_ANSWER);

    const result = await client.callTool({
      name: "orca_session_search",
      arguments: { target: "alpha", query: "probe" },
    });

    expect(result.isError).toBeFalsy();
    expect(router.data).toEqual([WITHOUT_TIMING]);
  });

  it("is in no page of a long answer, the first or a later one", async () => {
    const hits = Array.from({ length: 40 }, (_, index) => ({ title: `session ${index}` }));
    const long = { ...SEARCH_ANSWER, hits };
    const { client } = await connect("observe", long, { ORCA_MCP_OUTPUT_LIMIT_BYTES: "1024" });
    const target = "alpha";
    const operation = "cli:search";
    const first = await client.callTool({
      name: "orca_run_read",
      arguments: { target, operation, flags: { query: "probe", scope: "conversation" } },
    });

    type Page = { untrusted: string; truncated?: true; nextCursor?: string };
    const pages = [first.structuredContent as Page];
    let cursor = pages[0]?.nextCursor;
    while (cursor !== undefined) {
      const next = await client.callTool({
        name: "orca_run_page",
        arguments: { target, operation, cursor },
      });
      const page = next.structuredContent as Page;
      pages.push(page);
      cursor = page.nextCursor;
    }

    // A page that more follows ends with the marker; the last page has none.
    const text = pages
      .map((page) =>
        page.truncated === true
          ? page.untrusted.slice(0, -TRUNCATION_MARKER.length)
          : page.untrusted,
      )
      .join("");
    const { durationMs: _dropped, ...expected } = long;
    expect(pages.length).toBeGreaterThan(1);
    expect(JSON.parse(text)).toEqual(expected);
  });

  it("is left in an answer of another command", async () => {
    const answer = { worktrees: [], durationMs: 2 };
    const { client } = await connect("observe", answer);

    const result = await client.callTool({
      name: "orca_run_read",
      arguments: { target: "alpha", operation: "cli:worktree list" },
    });

    expect((result.structuredContent as { untrusted: unknown }).untrusted).toEqual(answer);
  });
});
