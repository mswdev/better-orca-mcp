import { describe, expect, it } from "vitest";
import { PENDING_RPC_METHODS } from "../_shared/rpc-pending.js";
import { getCliCatalog } from "../cli-catalog.js";
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, searchCommands } from "./command-search.js";

const catalog = getCliCatalog();
const HIDDEN_NAMES = new Set(
  catalog.commands.filter((command) => command.hidden).map((c) => c.name),
);
const REFUSED_NAMES = new Set(["claude-teams", "agent-teams-tmux", "mcp stdio-bridge"]);

describe("searchCommands", () => {
  it("returns name, summary and class, best first", () => {
    const [first] = searchCommands("list worktrees");

    expect(first).toEqual({
      name: "worktree list",
      surface: "cli",
      summary: "List Orca-managed worktrees",
      operationClass: "read",
    });
  });

  it("leaves runtime methods out unless asked for", () => {
    const results = searchCommands("show git blame for a file", { limit: MAX_SEARCH_LIMIT });

    expect(results.every((result) => result.surface === "cli")).toBe(true);
  });

  it("finds a runtime method, with the reason for its class as its summary", () => {
    const results = searchCommands("git blame", { includeMethods: true, limit: 3 });

    const blame = results.find((result) => result.name === "git.blame");
    expect(blame).toEqual({
      name: "git.blame",
      surface: "rpc",
      summary: "Shows blame for a file in a worktree.",
      operationClass: "read",
    });
  });

  it("ranks a method only methods match first", () => {
    const [first] = searchCommands("blame", { includeMethods: true });

    expect(first).toMatchObject({ name: "git.blame", surface: "rpc" });
  });

  it("keeps the best command first, above the method named like it", () => {
    const results = searchCommands("worktree show", {
      includeMethods: true,
      limit: MAX_SEARCH_LIMIT,
    });

    const order = results.map((result) => `${result.surface}:${result.name}`);
    expect(order[0]).toBe("cli:worktree show");
    expect(order.indexOf("rpc:worktree.show")).toBeGreaterThan(0);
  });

  it("finds an unclassified method, with an empty summary and no class", () => {
    const pending = PENDING_RPC_METHODS[0] ?? "";

    const results = searchCommands(pending, { includeMethods: true, limit: MAX_SEARCH_LIMIT });

    const found = results.find((result) => result.name === pending);
    expect(found).toMatchObject({ surface: "rpc", summary: "", operationClass: undefined });
  });

  it("ranks a browser method after the top-level command it backs", () => {
    const query = "click a button on the web page";

    const names = searchCommands(query, { includeMethods: true, limit: MAX_SEARCH_LIMIT }).map(
      (result) => result.name,
    );

    expect(names.indexOf("click")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("click")).toBeLessThan(names.indexOf("browser.click"));
  });

  it("finds a command by one of its aliases", () => {
    expect(searchCommands("worktree remove", { limit: 1 }).map((result) => result.name)).toEqual([
      "worktree rm",
    ]);
  });

  it("returns the default number of results, and keeps a limit within its bounds", () => {
    expect(searchCommands("list")).toHaveLength(DEFAULT_SEARCH_LIMIT);
    expect(searchCommands("list", { limit: 2.9 })).toHaveLength(2);
    expect(searchCommands("list", { limit: 0 })).toHaveLength(1);
    expect(searchCommands("list", { limit: 1000 })).toHaveLength(MAX_SEARCH_LIMIT);
    expect(searchCommands("list", { limit: Number.NaN })).toHaveLength(DEFAULT_SEARCH_LIMIT);
  });

  it("returns nothing for a request with no matching word", () => {
    expect(searchCommands("zzzz qqqq")).toEqual([]);
  });

  it("leaves hidden and always-refused commands out unless asked for", () => {
    const queries = [
      "bot item",
      "webhooks",
      "claude teams",
      "mcp stdio bridge",
      "agent teams tmux",
    ];

    const names = queries.flatMap((query) =>
      searchCommands(query, { limit: MAX_SEARCH_LIMIT }).map((result) => result.name),
    );

    expect(names.filter((name) => HIDDEN_NAMES.has(name) || REFUSED_NAMES.has(name))).toEqual([]);
  });

  it("includes hidden commands when asked for", () => {
    const names = searchCommands("bot item add", { includeHidden: true }).map((r) => r.name);

    expect(names[0]).toBe("bot item add");
  });

  it("includes always-refused commands and entry points when asked for", () => {
    const bridge = searchCommands("mcp stdio bridge", { includeRefused: true, limit: 1 });
    const teams = searchCommands("claude teams", { includeRefused: true, limit: 1 });

    expect(bridge).toEqual([
      { name: "mcp stdio-bridge", surface: "cli", summary: "", operationClass: "self" },
    ]);
    expect(teams.map((result) => result.name)).toEqual(["claude-teams"]);
  });

  it("gives the same results for the same request", () => {
    expect(searchCommands("send a message")).toEqual(searchCommands("send a message"));
  });
});
