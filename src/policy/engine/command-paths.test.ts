import { describe, expect, it } from "vitest";
import type { BackendArgs } from "../../backend/request.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { formatOperationAddress, parseOperationAddress } from "../../catalog/operation.js";
import { hasFlagLikePositional, listCommandPaths, withEverySpelling } from "./command-paths.js";

function pathsOf(operation: string, args: BackendArgs | undefined): string[] {
  return listCommandPaths(parseOperationAddress(operation), args).map(formatOperationAddress);
}

function cliArgs(...positionals: string[]): BackendArgs {
  return { kind: "cli", positionals, flags: {} };
}

describe("listCommandPaths", () => {
  it("extends a CLI operation by each leading positional argument, shortest first", () => {
    expect(pathsOf("cli:auth", cliArgs("login", "now"))).toEqual([
      "cli:auth",
      "cli:auth login",
      "cli:auth login now",
    ]);
  });

  it("stops at the first argument that cannot be a command word", () => {
    expect(pathsOf("cli:worktree rm", cliArgs("My Branch", "rm"))).toEqual(["cli:worktree rm"]);
  });

  it("stops at the longest name a command path can have", () => {
    const paths = pathsOf("cli:a", cliArgs("b", "c", "d", "e", "f", "g", "h"));

    expect(paths.at(-1)).toBe("cli:a b c d e f");
  });

  it("gives the operation alone without positional arguments", () => {
    expect(pathsOf("cli:worktree list", cliArgs())).toEqual(["cli:worktree list"]);
  });

  it("gives the operation alone without arguments", () => {
    expect(pathsOf("cli:auth", undefined)).toEqual(["cli:auth"]);
  });

  it("gives an RPC operation alone", () => {
    expect(pathsOf("rpc:git.diff", { kind: "rpc", params: { path: "a" } })).toEqual([
      "rpc:git.diff",
    ]);
  });

  it("gives a CLI operation alone when its arguments are RPC parameters", () => {
    expect(pathsOf("cli:auth", { kind: "rpc" })).toEqual(["cli:auth"]);
  });
});

describe("hasFlagLikePositional", () => {
  it.each([["--json"], ["--environment=other"], ["--"]])("finds %s", (word) => {
    expect(hasFlagLikePositional(cliArgs("ok", word))).toBe(true);
  });

  it.each([["-x"], ["feature-x"], ["a--b"]])("accepts %s", (word) => {
    expect(hasFlagLikePositional(cliArgs(word))).toBe(false);
  });

  it("ignores RPC parameters", () => {
    expect(hasFlagLikePositional({ kind: "rpc", params: { value: "--json" } })).toBe(false);
  });
});

describe("withEverySpelling", () => {
  const catalog = getCliCatalog();

  it("adds the canonical name and every alias of a catalogued command", () => {
    const paths = withEverySpelling([parseOperationAddress("cli:worktree remove")], catalog);

    expect(paths.map(formatOperationAddress)).toEqual([
      "cli:worktree remove",
      "cli:worktree rm",
      "cli:worktree delete",
    ]);
  });

  it("keeps an uncatalogued path and an RPC path as they are, each once", () => {
    const paths = withEverySpelling(
      [
        parseOperationAddress("cli:not-a-command"),
        parseOperationAddress("rpc:git.diff"),
        parseOperationAddress("cli:not-a-command"),
      ],
      catalog,
    );

    expect(paths.map(formatOperationAddress)).toEqual(["cli:not-a-command", "rpc:git.diff"]);
  });
});
