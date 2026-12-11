import { describe, expect, it } from "vitest";
import { commandCandidates } from "./command-candidates.js";

describe("commandCandidates", () => {
  it("lists every prefix of the operation's words", () => {
    const operation = { surface: "cli", name: "worktree list" } as const;

    const candidates = commandCandidates(operation, []);

    expect(candidates).toEqual(["worktree", "worktree list"]);
  });

  it("adds command-shaped positionals, which Orca would read as command words", () => {
    const operation = { surface: "cli", name: "worktree" } as const;

    const candidates = commandCandidates(operation, ["ps", "extra"]);

    expect(candidates).toEqual(["worktree", "worktree ps", "worktree ps extra"]);
  });

  it("finds Orca's pre-parser command reached through a positional", () => {
    expect(commandCandidates({ surface: "cli", name: "mcp" }, ["stdio-bridge"])).toContain(
      "mcp stdio-bridge",
    );
  });

  it("stops at the first positional that cannot be a command word", () => {
    const operation = { surface: "cli", name: "terminal read" } as const;

    const candidates = commandCandidates(operation, ["/path/to/file", "send"]);

    expect(candidates).toEqual(["terminal", "terminal read"]);
  });
});
