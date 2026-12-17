/**
 * No workflow in this repository restores or saves an Actions cache. The Orca drift workflow runs
 * code built from an Orca release nobody here has reviewed, in scheduled and dispatched runs from
 * the default branch, which GitHub gives write access to that branch's cache; a cache entry it saved
 * under a key another job restores would be unpacked over that job's checkout before any check
 * ran. These tests read the workflow files as text and fail when one of them gains a cache.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WORKFLOWS = new URL("../../.github/workflows/", import.meta.url);

/** One rule a workflow's text must keep, and the problem it reports when broken. */
interface CacheRule {
  readonly problem: string;
  readonly isBroken: (text: string) => boolean;
}

/** How many times a pattern occurs in a text. */
function occurrences(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

const RULES: readonly CacheRule[] = [
  {
    problem: "no workflow-level cache-mode: none",
    isBroken: (text) => occurrences(text, /^cache-mode: none$/gm) !== 1,
  },
  {
    problem: "a job sets its own cache-mode",
    isBroken: (text) => /^\s+cache-mode:/m.test(text),
  },
  {
    problem: "uses actions/cache",
    isBroken: (text) => /uses:\s*["']?actions\/cache[@/]/.test(text),
  },
  {
    problem: "a step sets a cache input",
    isBroken: (text) => /^\s+cache:/m.test(text),
  },
  {
    problem: "a build uses the Actions cache (type=gha)",
    isBroken: (text) => text.includes("type=gha"),
  },
  {
    problem: "a setup-node step leaves its automatic cache on",
    isBroken: (text) =>
      occurrences(text, /uses:\s*actions\/setup-node@/g) !==
      occurrences(text, /^\s+package-manager-cache: false$/gm),
  },
];

/**
 * The cache rules a workflow's text breaks.
 *
 * @param text - A workflow file.
 * @returns The problems, empty when it keeps every rule.
 */
function cacheProblems(text: string): string[] {
  return RULES.filter((rule) => rule.isBroken(text)).map((rule) => rule.problem);
}

/** A workflow that keeps every rule, with one setup-node step. */
const CLEAN = `name: t
on: push
permissions: {}
cache-mode: none
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@0000000000000000000000000000000000000000 # v7
        with:
          node-version: "24"
          package-manager-cache: false
      - run: npm ci
`;

describe("the repository's workflows", () => {
  const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));

  it("include the CI and drift workflows", () => {
    expect(files).toEqual(expect.arrayContaining(["ci.yml", "orca-drift.yml"]));
  });

  it.each(files)("%s restores and saves no Actions cache", (name) => {
    const text = readFileSync(new URL(name, WORKFLOWS), "utf8");

    expect(cacheProblems(text)).toEqual([]);
  });
});

describe("cacheProblems", () => {
  it("finds nothing in a workflow that keeps every rule", () => {
    expect(cacheProblems(CLEAN)).toEqual([]);
  });

  it.each([
    [
      "no cache-mode",
      CLEAN.replace("cache-mode: none\n", ""),
      "no workflow-level cache-mode: none",
    ],
    [
      "a readable cache",
      CLEAN.replace("cache-mode: none", "cache-mode: read"),
      "no workflow-level cache-mode: none",
    ],
    [
      "a job's own cache-mode",
      CLEAN.replace("    runs-on:", "    cache-mode: write\n    runs-on:"),
      "a job sets its own cache-mode",
    ],
    [
      "actions/cache",
      CLEAN.replace("      - run: npm ci", "      - uses: actions/cache@v5\n      - run: npm ci"),
      "uses actions/cache",
    ],
    [
      "actions/cache/restore",
      CLEAN.replace(
        "      - run: npm ci",
        "      - uses: actions/cache/restore@v5\n      - run: npm ci",
      ),
      "uses actions/cache",
    ],
    [
      "setup-node's cache input",
      CLEAN.replace(
        '          node-version: "24"',
        '          node-version: "24"\n          cache: "npm"',
      ),
      "a step sets a cache input",
    ],
    [
      "a build cache",
      CLEAN.replace(
        "      - run: npm ci",
        "      - run: docker buildx build --cache-from type=gha .",
      ),
      "a build uses the Actions cache (type=gha)",
    ],
    [
      "setup-node's automatic cache",
      CLEAN.replace("          package-manager-cache: false\n", ""),
      "a setup-node step leaves its automatic cache on",
    ],
  ])("refuses %s", (_name, text, problem) => {
    expect(cacheProblems(text)).toContain(problem);
  });
});
