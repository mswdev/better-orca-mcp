import { describe, expect, it } from "vitest";
import { buildLexicalIndex, type IndexedDocument } from "./lexical-index.js";

const MAX_TERMS = 32;

/** A document with a name field and a summary field. */
function document(name: string, summary: string): IndexedDocument {
  return {
    name,
    fields: [
      { text: name, weight: 3 },
      { text: summary, weight: 1 },
    ],
  };
}

const DOCUMENTS = [
  document("worktree list", "List worktrees"),
  document("worktree rm", "Remove a worktree"),
  document("terminal read", "Read terminal output"),
  document("tab list", "List browser tabs"),
];

/** The names a query ranks, in order. */
function namesFor(query: string, maxTerms = MAX_TERMS): string[] {
  return buildLexicalIndex(DOCUMENTS)
    .rank(query, maxTerms)
    .map((ranked) => ranked.document.name);
}

describe("buildLexicalIndex", () => {
  it("ranks a match in the name above a match only in the summary", () => {
    expect(namesFor("remove")).toEqual(["worktree rm"]);
    expect(namesFor("worktree list")[0]).toBe("worktree list");
  });

  it("returns only documents that match, with positive scores", () => {
    const ranked = buildLexicalIndex(DOCUMENTS).rank("terminal output", MAX_TERMS);

    expect(ranked.map((entry) => entry.document.name)).toEqual(["terminal read"]);
    expect(ranked[0]?.score).toBeGreaterThan(0);
  });

  it("breaks ties by name", () => {
    const twins = [document("b", "same words"), document("a", "same words")];

    const names = buildLexicalIndex(twins)
      .rank("same", MAX_TERMS)
      .map((entry) => entry.document.name);

    expect(names).toEqual(["a", "b"]);
  });

  it("gives the same order every time, the shorter document first on equal matches", () => {
    expect(namesFor("list")).toEqual(namesFor("list"));
    expect(namesFor("list")).toEqual(["worktree list", "tab list"]);
  });

  it("ignores query terms past the limit and words no document holds", () => {
    expect(namesFor("worktree terminal", 1)).toEqual(["worktree list", "worktree rm"]);
    expect(namesFor("nothing matches")).toEqual([]);
  });

  it("returns the indexed documents themselves", () => {
    const ranked = buildLexicalIndex(DOCUMENTS).rank("tabs", MAX_TERMS);

    expect(ranked[0]?.document).toBe(DOCUMENTS[3]);
  });
});
