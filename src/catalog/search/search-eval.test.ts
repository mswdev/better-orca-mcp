import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import { searchCommands } from "./command-search.js";
import evaluation from "./search-eval.json" with { type: "json" };

/** The fewest requests the evaluation holds. */
const MIN_CASES = 50;
/** A case passes when an expected command is among this many results. */
const PASS_DEPTH = 5;
/** The fewest cases whose first result is expected. */
const MIN_FIRST_HITS = 65;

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

/** True when a name is a canonical command or a pre-parser entry point at the pin. */
function isKnownName(name: string): boolean {
  return (
    catalog.findCommand(name)?.name === name || catalog.findPreParserEntryPoint(name) !== undefined
  );
}

/** Where the first expected command lands in a case's results: 0 for first, -1 for missing. */
function rankOf(entry: (typeof evaluation.cases)[number]): number {
  const results = searchCommands(entry.request, {
    limit: PASS_DEPTH,
    includeHidden: "includeHidden" in entry,
    includeRefused: "includeRefused" in entry,
  });
  return results.findIndex((result) => entry.expected.includes(result.name));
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

  it("finds an expected command in the first five for every request but the known misses", () => {
    const misses = ranks.filter((entry) => entry.rank < 0).map((entry) => entry.request);

    expect(misses.sort()).toEqual(Object.keys(KNOWN_MISSES).sort());
  });

  it("puts an expected command first for most requests", () => {
    const firstHits = ranks.filter((entry) => entry.rank === 0).length;

    expect(firstHits).toBeGreaterThanOrEqual(MIN_FIRST_HITS);
  });
});
