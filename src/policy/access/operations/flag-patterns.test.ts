import { describe, expect, it } from "vitest";
import {
  AGENT_ID_PATTERN,
  EFFORT_PATTERN,
  FREE_TEXT_PATTERN,
  MODEL_ID_PATTERN,
  REPOSITORY_SELECTOR_PATTERN,
  REQUEST_ID_PATTERN,
  WORKTREE_ID_PATTERN,
  WORKTREE_NAME_PATTERN,
  WORKTREE_SELECTOR_PATTERN,
  wholeValuePattern,
} from "./flag-patterns.js";

const UUID = "00000000-0000-4000-8000-0000000000a1";

describe("wholeValuePattern", () => {
  it("matches only a whole value", () => {
    const pattern = wholeValuePattern(REQUEST_ID_PATTERN);

    expect(pattern.test(UUID)).toBe(true);
    expect(pattern.test(`x${UUID}`)).toBe(false);
    expect(pattern.test(`${UUID} --json`)).toBe(false);
  });
});

describe("the action flag patterns", () => {
  it.each([
    ["free text across lines", FREE_TEXT_PATTERN, "line one\nline two\t--environment=x"],
    ["an agent id", AGENT_ID_PATTERN, "claude"],
    ["a repository selector", REPOSITORY_SELECTOR_PATTERN, `id:${UUID}`],
    ["a worktree id", WORKTREE_ID_PATTERN, `${UUID}::/path/to/data/wt one`],
    ["a worktree selector", WORKTREE_SELECTOR_PATTERN, `id:${UUID}::/path/to/data/wt`],
    ["a worktree name", WORKTREE_NAME_PATTERN, "fix-login.2"],
    ["a model id", MODEL_ID_PATTERN, "provider/model-1[1m]"],
    ["an effort", EFFORT_PATTERN, "xhigh"],
  ])("accepts %s", (_name, pattern, value) => {
    expect(wholeValuePattern(pattern).test(value)).toBe(true);
  });

  it.each([
    ["empty free text", FREE_TEXT_PATTERN, ""],
    ["an agent id that is a flag", AGENT_ID_PATTERN, "--agent"],
    ["a repository by path", REPOSITORY_SELECTOR_PATTERN, "path:/path/to/data"],
    ["a repository by name", REPOSITORY_SELECTOR_PATTERN, "project"],
    ["a worktree id with a control character", WORKTREE_ID_PATTERN, `${UUID}::/path/\u001b[2J`],
    ["a worktree id with a C1 control character", WORKTREE_ID_PATTERN, `${UUID}::/path/\u0085`],
    ["a worktree id with a line separator", WORKTREE_ID_PATTERN, `${UUID}::/path/a\u2028b`],
    ["a worktree id with a paragraph separator", WORKTREE_ID_PATTERN, `${UUID}::/path/a\u2029b`],
    ["a worktree id with a relative path", WORKTREE_ID_PATTERN, `${UUID}::path`],
    ["a worktree selector by path", WORKTREE_SELECTOR_PATTERN, "path:/path/to/data"],
    ["a worktree name with a slash", WORKTREE_NAME_PATTERN, "a/b"],
    ["a worktree name starting with a dash", WORKTREE_NAME_PATTERN, "-rf"],
    ["a model id with a space", MODEL_ID_PATTERN, "a b"],
    ["an effort in capitals", EFFORT_PATTERN, "HIGH"],
    ["a request id that is not a UUID", REQUEST_ID_PATTERN, "request-1"],
  ])("refuses %s", (_name, pattern, value) => {
    expect(wholeValuePattern(pattern).test(value)).toBe(false);
  });
});
