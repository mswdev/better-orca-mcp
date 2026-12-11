import { describe, expect, it } from "vitest";
import { stemWord, toQueryTerms, toSearchTerms } from "./search-text.js";

describe("stemWord", () => {
  it.each([
    ["worktrees", "worktre"],
    ["worktree", "worktre"],
    ["replies", "repli"],
    ["reply", "repli"],
    ["access", "access"],
    ["addresses", "address"],
    ["boxes", "box"],
    ["patches", "patch"],
    ["pushes", "push"],
    ["scheduled", "schedul"],
    ["schedule", "schedul"],
    ["running", "run"],
    ["readiness", "readi"],
    ["calling", "call"],
    ["tab", "tab"],
    ["is", "is"],
  ])("folds %s to %s", (word, stem) => {
    expect(stemWord(word)).toBe(stem);
  });
});

describe("toSearchTerms", () => {
  it("lower-cases, splits on punctuation, drops common words and stems", () => {
    expect(toSearchTerms("Show me ALL my work-trees, please!")).toEqual(["show", "work", "tre"]);
  });

  it("returns nothing for text without words", () => {
    expect(toSearchTerms("  -- ?! ")).toEqual([]);
  });
});

describe("toQueryTerms", () => {
  it("adds each pair of neighbouring words written as one", () => {
    expect(toQueryTerms("go to the page")).toEqual(["go", "pag", "goto", "toth", "thepag"]);
  });

  it("returns nothing for a request without words", () => {
    expect(toQueryTerms("")).toEqual([]);
  });
});
