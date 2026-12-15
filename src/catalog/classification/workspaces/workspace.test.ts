import { describe, expect, it } from "vitest";
import { parseLikeOrca } from "../../../test-support/orca-argument-parser.js";
import { type CallArguments, classifyCall } from "../../arguments/call-class.js";
import { getClassificationLookup } from "../../classification-lookup.js";
import type { OperationAddress, OperationClass } from "../../operation.js";

/**
 * `cli:search` is a read only when it cannot match the identifier index: with `--scope
 * conversation`, or when it only reads the index report (`--index-status`). Orca at the pinned
 * commit: `parseSearchCommand` in `src/cli/session-search/search-command-arguments.ts`, the
 * default scope `all` in `src/main/ai-vault-search/query/session-search-engine.ts:110`.
 */

const lookup = getClassificationLookup();
const SEARCH: OperationAddress = { surface: "cli", name: "search" };
const SEARCH_SESSIONS: OperationAddress = { surface: "rpc", name: "aiVault.searchSessions" };
/** The flags Orca's parser treats as switches among `search`'s (`CLI_BOOLEAN_FLAGS`). */
const SEARCH_SWITCHES: ReadonlySet<string> = new Set(["debug", "fresh", "index-status"]);

/** One call: its label, its flags, its positionals and the class it must have. */
type Row = readonly [
  label: string,
  flags: Readonly<Record<string, unknown>>,
  positionals: readonly string[],
  expected: OperationClass,
];

/** A query, and the scope that keeps a search a read. */
const CONVERSATION = { query: "q", scope: "conversation" };

/** Every call the rule decides, with its class. */
const ROWS: readonly Row[] = [
  ["no scope", { query: "q" }, [], "write"],
  ["no scope, the query as a positional", {}, ["q"], "write"],
  ["--scope=conversation", CONVERSATION, [], "read"],
  ["--scope=conversation, the query as a positional", { scope: "conversation" }, ["q"], "read"],
  ["--scope=all", { query: "q", scope: "all" }, [], "write"],
  ["another value", { query: "q", scope: "tools" }, [], "write"],
  ["the value in another case", { query: "q", scope: "Conversation" }, [], "write"],
  ["the value with a space", { query: "q", scope: "conversation " }, [], "write"],
  ["an empty value, which Orca reads as its default", { query: "q", scope: "" }, [], "write"],
  ["--scope with no value", { query: "q", scope: true }, [], "write"],
  [
    "the flag twice, conversation last",
    { query: "q", scope: ["all", "conversation"] },
    [],
    "write",
  ],
  ["the flag twice, all last", { query: "q", scope: ["conversation", "all"] }, [], "write"],
  ["the flag as a list of one", { query: "q", scope: ["conversation"] }, [], "write"],
  ["conversation with --fresh", { ...CONVERSATION, fresh: true }, [], "write"],
  ["all with --fresh", { query: "q", scope: "all", fresh: true }, [], "write"],
  ["conversation with --debug", { ...CONVERSATION, debug: true }, [], "write"],
  ["--index-status alone", { "index-status": true }, [], "read"],
  [
    "--index-status with a query, which Orca refuses",
    { "index-status": true, query: "q" },
    [],
    "read",
  ],
  ["--index-status with a positional query", { "index-status": true }, ["q"], "read"],
  ["--index-status with a value, which Orca reads as set", { "index-status": "false" }, [], "read"],
  ["--index-status with an empty value", { "index-status": "" }, [], "read"],
  ["--index-status as an empty list, which renders nothing", { "index-status": [] }, [], "write"],
  [
    "--index-status as an empty list, with a query",
    { query: "q", "index-status": [] },
    [],
    "write",
  ],
  ["--scope as an empty list", { query: "q", scope: [] }, [], "write"],
  ["--index-status with --scope=all", { "index-status": true, scope: "all" }, [], "write"],
  ["--index-status with --debug", { "index-status": true, debug: true }, [], "write"],
  ["conversation with --agent", { ...CONVERSATION, agent: "claude" }, [], "read"],
  ["conversation with --cursor", { ...CONVERSATION, cursor: "ss2.e30" }, [], "read"],
  ["conversation with --limit", { ...CONVERSATION, limit: "5" }, [], "read"],
  ["conversation with --path", { ...CONVERSATION, path: "/path/to/data" }, [], "read"],
  ["conversation with --since", { ...CONVERSATION, since: "2026-08-01T00:00:00Z" }, [], "read"],
  ["conversation with --sort", { ...CONVERSATION, sort: "newest" }, [], "read"],
  ["--agent with no scope", { query: "q", agent: "claude" }, [], "write"],
  ["--cursor with no scope", { query: "q", cursor: "ss2.e30" }, [], "write"],
  ["--sort with no scope", { query: "q", sort: "newest" }, [], "write"],
  ["conversation with a flag Orca adds later", { ...CONVERSATION, future: "x" }, [], "write"],
  ["no flags at all, which Orca refuses", {}, [], "write"],
];

/** A call's arguments on the target's own machine. */
function call(flags: Readonly<Record<string, unknown>>, positionals: readonly string[]) {
  const args: CallArguments = { positionals, flags, hasExecutionHost: false };
  return args;
}

/** The argument list the CLI backend renders: positionals, then one `--name=value` per value. */
function renderLikeBackend(
  flags: Readonly<Record<string, unknown>>,
  positionals: readonly string[],
) {
  const tokens = Object.entries(flags).flatMap(([name, value]) => {
    const values = Array.isArray(value) ? value : [value];
    return values.map((item) => (item === true ? `--${name}` : `--${name}=${String(item)}`));
  });
  return ["search", ...positionals, ...tokens];
}

/** Whether Orca reads a search at scope conversation, or the index report, from an argument list. */
function isConversationOrReport(argv: readonly string[]): boolean {
  const { flags } = parseLikeOrca(argv, SEARCH_SWITCHES);
  return flags.get("scope") === "conversation" || flags.has("index-status");
}

describe("cli:search's classes", () => {
  it.each(ROWS)("%s is %s", (_label, flags, positionals, expected) => {
    expect(classifyCall(SEARCH, call(flags, positionals), { lookup })).toBe(expected);
  });

  it("is never a read when Orca would search at any scope but conversation", () => {
    const reads = ROWS.filter(([, flags, positionals]) => {
      return classifyCall(SEARCH, call(flags, positionals), { lookup }) === "read";
    });

    const wrong = reads.filter(([, flags, positionals]) => {
      return !isConversationOrReport(renderLikeBackend(flags, positionals));
    });

    expect(reads.length).toBeGreaterThan(0);
    expect(wrong.map(([label]) => label)).toEqual([]);
  });

  it("reads --scope conversation and --scope=conversation alike, as Orca's parser does", () => {
    const spaced = parseLikeOrca(["search", "q", "--scope", "conversation"], SEARCH_SWITCHES);
    const joined = parseLikeOrca(["search", "q", "--scope=conversation"], SEARCH_SWITCHES);

    expect(spaced).toEqual(joined);
  });

  it("is write on another machine of the target, even at scope conversation", () => {
    const elsewhere: CallArguments = {
      positionals: [],
      flags: CONVERSATION,
      hasExecutionHost: true,
    };

    expect(classifyCall(SEARCH, elsewhere, { lookup })).toBe("write");
  });

  it("is write when the arguments are not known", () => {
    expect(classifyCall(SEARCH, undefined, { lookup })).toBe("write");
  });

  it("keeps the runtime method write, at scope conversation too", () => {
    expect(classifyCall(SEARCH_SESSIONS, call(CONVERSATION, []), { lookup })).toBe("write");
    expect(lookup.lookup(SEARCH_SESSIONS)).toBe("write");
  });
});
