import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { getCliCatalog } from "../cli-catalog.js";
import { type CommandSearchResult, searchCommands } from "./command-search.js";
import evaluation from "./search-eval.json" with { type: "json" };

/** The fewest requests the evaluation holds. */
const MIN_CASES = 50;
/** A case passes when an expected command or method is among this many results. */
const PASS_DEPTH = 5;
/** The fewest cases whose first result is expected. */
const MIN_FIRST_HITS = 65;
/** The prefix of an expected runtime method: `rpc:git.diff`. */
const RPC_PREFIX = "rpc:";
/** The fewest requests only a runtime method answers. */
const MIN_METHOD_CASES = 3;

/**
 * Requests the ranking misses at the pin, each with why. The test fails when one starts passing,
 * so an improvement is recorded here rather than hidden.
 */
const KNOWN_MISSES: Readonly<Record<string, string>> = {
  "what is each worktree and its agents doing right now":
    "worktree ps says 'compact orchestration summary'; no request word but worktree meets it",
  "type a command into a running terminal":
    "terminal send says 'send input to a live terminal'; 'type' meets the browser typing commands",
  "what did the agent reply":
    "agent read says 'what an agent said'; 'reply' meets the reply commands",
  "read the page's accessibility tree":
    "emulator ax says 'dump the accessibility tree', a closer match than snapshot's summary",
  "move a jira issue to done":
    "jira status set says 'transition'; 'move' meets drive move and mouse move",
  "list installed plugins":
    "stemming folds 'installed' into 'install', so plugin install outranks plugin list",
};

const catalog = getCliCatalog();
const rpcCatalog = getRpcCatalog();

/** One evaluation case. */
type EvaluationCase = (typeof evaluation.cases)[number];

/**
 * True when a name is a canonical command or a pre-parser entry point at the pin, or `rpc:` and a
 * runtime method at the pin.
 */
function isKnownName(name: string): boolean {
  if (name.startsWith(RPC_PREFIX)) {
    return rpcCatalog.findMethod(name.slice(RPC_PREFIX.length)) !== undefined;
  }
  return (
    catalog.findCommand(name)?.name === name || catalog.findPreParserEntryPoint(name) !== undefined
  );
}

/** A case's results, runtime methods included, as the fixture names them. */
function resultNames(entry: EvaluationCase, includeMethods: boolean): string[] {
  const results = searchCommands(entry.request, {
    limit: PASS_DEPTH,
    includeHidden: "includeHidden" in entry,
    includeRefused: "includeRefused" in entry,
    includeMethods,
  });
  return results.map((result: CommandSearchResult) =>
    result.surface === "rpc" ? `${RPC_PREFIX}${result.name}` : result.name,
  );
}

/** Where the first expected command or method lands in a case's results: 0 for first, -1 for missing. */
function rankOf(entry: EvaluationCase): number {
  return resultNames(entry, true).findIndex((name) => entry.expected.includes(name));
}

/** True for a case only a runtime method answers. */
function isMethodOnly(entry: EvaluationCase): boolean {
  return entry.expected.every((name) => name.startsWith(RPC_PREFIX));
}

describe("the search evaluation fixture", () => {
  it("holds enough distinct plain-language requests", () => {
    const requests = evaluation.cases.map((entry) => entry.request);

    expect(requests.length).toBeGreaterThanOrEqual(MIN_CASES);
    expect(new Set(requests).size).toBe(requests.length);
  });

  it("expects only canonical commands at the pin", () => {
    const unknown = evaluation.cases.flatMap((entry) =>
      entry.expected.filter((name) => !isKnownName(name)),
    );

    expect(unknown).toEqual([]);
  });
});

describe("the search ranking against the evaluation", () => {
  const ranks = evaluation.cases.map((entry) => ({ request: entry.request, rank: rankOf(entry) }));

  it("finds an expected command or method in the first five for every request but the known misses", () => {
    const misses = ranks.filter((entry) => entry.rank < 0).map((entry) => entry.request);

    expect(misses.sort()).toEqual(Object.keys(KNOWN_MISSES).sort());
  });

  it("puts an expected command first for most requests", () => {
    const firstHits = ranks.filter((entry) => entry.rank === 0).length;

    expect(firstHits).toBeGreaterThanOrEqual(MIN_FIRST_HITS);
  });

  it("holds requests only a runtime method answers", () => {
    expect(evaluation.cases.filter(isMethodOnly).length).toBeGreaterThanOrEqual(MIN_METHOD_CASES);
  });

  it("puts the same command first with methods as without them", () => {
    const changed = evaluation.cases
      .filter((entry) => !isMethodOnly(entry))
      .filter((entry) => resultNames(entry, true)[0] !== resultNames(entry, false)[0])
      .map((entry) => entry.request);

    expect(changed).toEqual([]);
  });
});
