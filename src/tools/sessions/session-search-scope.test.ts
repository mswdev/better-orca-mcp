import { afterAll, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { CliArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { createLocalTarget } from "../../fleet/target.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { TIERS, type Tier, type TransportMode } from "../../policy/tier.js";
import {
  FakeBackend,
  FakeTargetRegistry,
  pairedTarget,
} from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  connectToolClient,
  errorOf,
  type ToolServerSetup,
} from "../../test-support/gate/tool-client.js";
import {
  connectExecuteWorld,
  type ExecuteWorld,
  executeScript,
} from "../../test-support/sandbox/execute-world.js";
import { ORCA_RUN_READ_TOOL } from "../catalog/orca-run-read.js";
import { ORCA_RUN_WRITE_TOOL } from "../catalog/orca-run-write.js";
import { ORCA_SESSION_SEARCH_TOOL } from "./orca-session-search.js";
import { SearchOutputSchema } from "./search-output.js";

/**
 * Session search through every door a client has, at every tier, through the real policy gate
 * over a fake backend: a search at scope `conversation` is a read everywhere; a search with scope
 * `all`, or with no scope (Orca's default is `all`), is a write. Expected outcomes are written out,
 * not computed from the gate's matrix.
 */

/** Real sandbox workers start in tens of milliseconds; a whole script test gets this long. */
const TEST_TIMEOUT_MS = 30_000;
const MODES: readonly TransportMode[] = ["stdio", "http"];
/** The tiers that may write. */
const WRITE_TIERS: readonly Tier[] = ["full-confirm", "full"];
/** An empty page of results, as Orca answers a search. */
const EMPTY_RESULTS = { kind: "results", hits: [], page: { cursor: null, hasMore: false } };

/** The three searches: what each passes as flags besides the query. */
const SEARCHES = {
  conversation: { scope: "conversation" },
  all: { scope: "all" },
  "no scope": {},
} as const;
type SearchName = keyof typeof SEARCHES;
const SEARCH_NAMES = Object.keys(SEARCHES) as SearchName[];

/** `allowed`, or the reason the gate refuses. */
type Expected = "allowed" | "tier" | "class_limit";

/** Whether a search keeps the class `read`. */
function isRead(search: SearchName): boolean {
  return search === "conversation";
}

/** orca_run_write and a script's orca.run: a read everywhere; a write only where writing is allowed. */
function expectedThroughGate(search: SearchName, tier: Tier): Expected {
  return isRead(search) || WRITE_TIERS.includes(tier) ? "allowed" : "tier";
}

/** orca_run_read runs only reads, at every tier. */
function expectedThroughRunRead(search: SearchName): Expected {
  return isRead(search) ? "allowed" : "class_limit";
}

/** The gate's lookup, configuration (at `full`) and audit sink, for a world's events. */
function gateParts(world: { readonly events: AuditEvent[] }) {
  return {
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    audit: { record: async (event: AuditEvent) => void world.events.push(event) },
    turns: new AnswerTurns(),
  };
}

/** A gate configured at `full`, over a backend that answers every search with an empty page. */
function buildWorld() {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(() => EMPTY_RESULTS);
  const gate = new AuditedPolicyGate({ ...gateParts({ events }), router: backend });
  const targets = new FakeTargetRegistry([createLocalTarget(), pairedTarget("paired")]);
  return { gate, backend, events, targets };
}

/** The server behind a client at a tier over a mode, offering every search door but scripts. */
function setupFor(world: ReturnType<typeof buildWorld>, tier: Tier, mode: TransportMode) {
  const setup: ToolServerSetup = {
    tools: [ORCA_RUN_READ_TOOL, ORCA_RUN_WRITE_TOOL, ORCA_SESSION_SEARCH_TOOL],
    gate: world.gate,
    targets: world.targets,
    tier,
    mode,
  };
  return setup;
}

/** What a call came to: allowed, or the gate's refusal reason; the backend saw it only if allowed. */
async function outcomeOf(
  tool: string,
  args: Record<string, unknown>,
  context: { readonly tier: Tier; readonly mode: TransportMode },
): Promise<{ outcome: string; requests: number }> {
  const world = buildWorld();
  const result = await callToolOnce(setupFor(world, context.tier, context.mode), tool, args);
  const requests = world.backend.requests.length;
  if (result.isError !== true) {
    return { outcome: "allowed", requests };
  }
  const error = errorOf(result);
  return { outcome: `${String(error.code)}:${String(error.reason)}`, requests };
}

/** The outcome a test expects, in the form {@link outcomeOf} gives. */
function asOutcome(expected: Expected): { outcome: string; requests: number } {
  return expected === "allowed"
    ? { outcome: "allowed", requests: 1 }
    : { outcome: `policy_denied:${expected}`, requests: 0 };
}

const CASES = MODES.flatMap((mode) =>
  TIERS.flatMap((tier) => SEARCH_NAMES.map((search) => ({ mode, tier, search }))),
);

describe.each(CASES)("a $search search over $mode at $tier", ({ mode, tier, search }) => {
  const flags = { query: "probe", ...SEARCHES[search] };
  const command = { target: "local", operation: "cli:search", flags };

  it("through orca_run_read", async () => {
    const result = await outcomeOf("orca_run_read", command, { tier, mode });

    expect(result).toEqual(asOutcome(expectedThroughRunRead(search)));
  });

  it("through orca_run_write", async () => {
    const result = await outcomeOf("orca_run_write", command, { tier, mode });

    expect(result).toEqual(asOutcome(expectedThroughGate(search, tier)));
  });
});

describe.each(MODES.flatMap((mode) => TIERS.map((tier) => ({ mode, tier }))))(
  "orca_session_search over $mode at $tier",
  ({ mode, tier }) => {
    it("searches at scope conversation when none is given, at every tier", async () => {
      const world = buildWorld();
      const args = { target: "local", query: "probe" };

      const result = await callToolOnce(setupFor(world, tier, mode), "orca_session_search", args);

      expect(result.isError).toBeFalsy();
      const flags = world.backend.requests.map((request) => (request.args as CliArgs).flags);
      expect(flags.map((sent) => sent.scope)).toEqual(["conversation"]);
    });

    it("searches with scope all only at a tier that may write, refused below as policy_denied", async () => {
      const args = { target: "local", query: "probe", scope: "all" };

      const result = await outcomeOf("orca_session_search", args, { tier, mode });

      const expected = asOutcome(expectedThroughGate("all", tier));
      expect(result).toEqual(expected);
    });
  },
);

describe("orca_session_search's scope argument", () => {
  /** Calls the tool once at full over a fresh world; returns the result and the flags sent. */
  async function searchAtFull(args: Record<string, unknown>) {
    const world = buildWorld();
    const setup = setupFor(world, "full", "stdio");
    const result = await callToolOnce(setup, "orca_session_search", { target: "local", ...args });
    const flags = world.backend.requests.map((request) => (request.args as CliArgs).flags);
    return { result, flags };
  }

  it("passes scope all as one flag value", async () => {
    const { result, flags } = await searchAtFull({ query: "probe", scope: "all" });

    expect(result.isError).toBeFalsy();
    expect(flags).toEqual([{ query: "probe", scope: "all", limit: "20" }]);
  });

  it.each([
    ["a scope Orca does not have", "tools"],
    ["a scope in another case", "All"],
    ["an empty scope", ""],
  ])("refuses %s as invalid arguments, calling nothing", async (_label, scope) => {
    const { result, flags } = await searchAtFull({ query: "probe", scope });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(flags).toEqual([]);
  });

  it("refuses a cursor given out for the other scope before calling Orca", async () => {
    const world = buildWorld();
    const page = { kind: "results", hits: [], page: { cursor: "ss2.e30", hasMore: true } };
    const backend = new FakeBackend(() => page);
    const gate = new AuditedPolicyGate({ ...gateParts(world), router: backend });
    const setup = { ...setupFor(world, "full", "stdio"), gate };
    const first = await callToolOnce(setup, "orca_session_search", { target: "local", query: "q" });
    const cursor = first.structuredContent?.nextCursor;

    const other = await callToolOnce(setup, "orca_session_search", {
      target: "local",
      query: "q",
      scope: "all",
      cursor,
    });

    expect(typeof cursor).toBe("string");
    expect(errorOf(other)).toMatchObject({ code: "invalid_arguments" });
    expect(backend.requests).toHaveLength(1);
  });

  it("is described: what each scope searches, and the tier all needs", async () => {
    const world = buildWorld();
    const connection = await connectToolClient(setupFor(world, "observe", "stdio"));
    const { tools } = await connection.client.listTools();
    await connection.close();

    const tool = tools.find((entry) => entry.name === "orca_session_search");
    const properties = (tool?.inputSchema.properties ?? {}) as Record<string, unknown>;
    const scope = properties.scope;

    expect(tool?.description).toContain(
      "scope chooses what is searched: conversation (the default) searches what people and agents wrote;",
    );
    expect(tool?.description).toContain("all also searches the parts of identifiers");
    expect(tool?.description).toContain("Neither searches tool output.");
    expect(tool?.description).toContain(
      "A search with scope all needs a tier that may write: at observe and message it is refused with policy_denied.",
    );
    expect(scope).toMatchObject({ enum: ["conversation", "all"], default: "conversation" });
    expect(tool?.inputSchema.required).not.toContain("scope");
  });

  it("keeps the output schema as it was", () => {
    expect(Object.keys(SearchOutputSchema.shape)).toEqual([
      "target",
      "available",
      "reason",
      "hint",
      "hits",
      "unreadableHitCount",
      "hasMore",
      "nextCursor",
    ]);
  });
});

describe("the runtime method", () => {
  it.each(TIERS)("stays write at %s, at scope conversation too", async (tier) => {
    const args = {
      target: "paired",
      operation: "rpc:aiVault.searchSessions",
      params: { query: "probe", scope: "conversation" },
    };

    const read = await outcomeOf("orca_run_read", args, { tier, mode: "stdio" });
    const write = await outcomeOf("orca_run_write", args, { tier, mode: "stdio" });

    expect(read).toEqual(asOutcome("class_limit"));
    expect(write).toEqual(asOutcome(WRITE_TIERS.includes(tier) ? "allowed" : "tier"));
  });
});

const opened: ExecuteWorld[] = [];

afterAll(async () => {
  for (const world of opened.splice(0)) {
    await world.connection.close();
  }
});

/** Runs each search once, catching each refusal; returns `ok` or the error code, in order. */
const SCRIPT = `
  const searches = ${JSON.stringify(SEARCH_NAMES.map((search) => ({ query: "probe", ...SEARCHES[search] })))};
  const codes = [];
  for (const flags of searches) {
    try { await orca.run("alpha", "cli:search", { flags }); codes.push("ok"); }
    catch (error) { codes.push(error.code); }
  }
  return codes;`;

describe("a script's orca.run with --index-status as an empty list", () => {
  it(
    "is refused for its arguments, and classed write: the list renders no token, so Orca would search at scope all",
    async () => {
      const world = await connectExecuteWorld({
        mode: "stdio",
        tier: "observe",
        answer: () => EMPTY_RESULTS,
      });
      opened.push(world);
      const script = `
        const flags = { query: "probe", "index-status": [] };
        try { await orca.run("alpha", "cli:search", { flags }); return "ok"; }
        catch (error) { return error.code; }`;

      const { output } = await executeScript(world, script);

      expect(output?.untrusted.result).toBe("policy_denied");
      expect(output?.calls.map((call) => [call.operationClass, call.reason])).toEqual([
        ["write", "arguments_refused"],
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe.each(MODES.flatMap((mode) => TIERS.map((tier) => ({ mode, tier }))))(
  "a script's orca.run over $mode at $tier",
  ({ mode, tier }) => {
    it(
      "searches at scope conversation, and with all or no scope only where writing is allowed",
      async () => {
        const world = await connectExecuteWorld({ mode, tier, answer: () => EMPTY_RESULTS });
        opened.push(world);
        const expected = SEARCH_NAMES.map((search) => expectedThroughGate(search, tier));

        const { output } = await executeScript(world, SCRIPT);

        expect(output?.untrusted.result).toEqual(
          expected.map((decision) => (decision === "allowed" ? "ok" : "policy_denied")),
        );
        expect(output?.calls.map((call) => call.operationClass)).toEqual([
          "read",
          "write",
          "write",
        ]);
        expect(output?.calls.map((call) => call.reason ?? call.decision)).toEqual(expected);
      },
      TEST_TIMEOUT_MS,
    );
  },
);
