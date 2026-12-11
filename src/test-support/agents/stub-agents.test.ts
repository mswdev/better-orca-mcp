import { describe, expect, it } from "vitest";
import { STUB_AGENT, uniqueName, worktreeCreateArgs } from "./stub-agents.js";

describe("worktreeCreateArgs", () => {
  it("names the repo, an explicit setup decision and no parent", () => {
    expect(worktreeCreateArgs("repo-1", "plain")).toEqual([
      "worktree",
      "create",
      "--repo=id:repo-1",
      "--name=plain",
      "--setup=skip",
      "--no-parent",
    ]);
  });

  it("adds the stub agent and its surface, and the prompt only when given", () => {
    const withoutPrompt = worktreeCreateArgs("repo-1", "chat", { surface: "chat" });
    const withPrompt = worktreeCreateArgs("repo-1", "term", { surface: "terminal", prompt: "hi" });

    expect(withoutPrompt.slice(-2)).toEqual([`--agent=${STUB_AGENT}`, "--surface=chat"]);
    expect(withPrompt.slice(-3)).toEqual([
      `--agent=${STUB_AGENT}`,
      "--surface=terminal",
      "--prompt=hi",
    ]);
  });
});

describe("uniqueName", () => {
  it("keeps the prefix and adds a different suffix each time", () => {
    const first = uniqueName("mail");
    const second = uniqueName("mail");

    expect(first).toMatch(/^mail-[0-9a-f]{8}$/);
    expect(second).not.toBe(first);
  });
});
