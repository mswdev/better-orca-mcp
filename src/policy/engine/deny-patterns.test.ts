import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { matchesDenyPattern, parseDenyPattern } from "./deny-patterns.js";

function matches(pattern: string, operation: string): boolean {
  return matchesDenyPattern([parseDenyPattern(pattern)], parseOperationAddress(operation));
}

describe("parseDenyPattern", () => {
  it("keeps the operator's text", () => {
    const pattern = parseDenyPattern("cli:computer *");

    expect(pattern.source).toBe("cli:computer *");
  });

  it.each(["cli:worktree list", "cli:*", "rpc:*", "rpc:accounts.*", "rpc:*.list", "cli:computer*"])(
    "accepts %s",
    (value) => {
      expect(() => parseDenyPattern(value)).not.toThrow();
    },
  );

  it.each([
    ["no surface", "worktree list"],
    ["an unknown surface", "shell:ls"],
    ["the wildcard as the surface", "*"],
    ["an empty name", "cli:"],
    ["a capital letter in a CLI command", "cli:Worktree list"],
    ["a doubled space", "cli:worktree  list"],
    ["a leading space", "cli: worktree"],
    ["an RPC name ending in a dot", "rpc:accounts."],
    ["a character outside the surface's names", "rpc:git/diff"],
  ])("refuses %s", (_label, value) => {
    expect(() => parseDenyPattern(value)).toThrow(/deny pattern/);
  });

  it("does not quote the pattern in its error", () => {
    expect(() => parseDenyPattern("cli:Secret-Thing")).toThrow(/^((?!Secret-Thing).)*$/);
  });
});

describe("matchesDenyPattern", () => {
  it.each([
    ["cli:computer *", "cli:computer screenshot"],
    ["cli:computer *", "cli:computer click"],
    ["rpc:accounts.*", "rpc:accounts.list"],
    ["rpc:accounts.*", "rpc:accounts.select.default"],
    ["cli:*", "cli:worktree rm"],
    ["cli:worktree rm", "cli:worktree rm"],
    ["rpc:*.list", "rpc:accounts.list"],
  ])("%s matches %s", (pattern, operation) => {
    expect(matches(pattern, operation)).toBe(true);
  });

  it.each([
    ["cli:worktree", "cli:worktree rm", "anchored at the end"],
    ["cli:rm", "cli:worktree rm", "anchored at the start"],
    ["cli:computer *", "cli:computer", "the wildcard follows a space"],
    ["rpc:accounts.*", "cli:accounts list", "another surface"],
    ["rpc:git.diff", "rpc:gitXdiff.x", "a dot is literal"],
  ])("%s does not match %s (%s)", (pattern, operation) => {
    expect(matches(pattern, operation)).toBe(false);
  });

  it("matches when any pattern matches", () => {
    const patterns = ["cli:repo *", "rpc:git.*"].map(parseDenyPattern);

    expect(matchesDenyPattern(patterns, parseOperationAddress("rpc:git.diff"))).toBe(true);
  });

  it("matches nothing without patterns", () => {
    expect(matchesDenyPattern([], parseOperationAddress("cli:worktree rm"))).toBe(false);
  });
});
