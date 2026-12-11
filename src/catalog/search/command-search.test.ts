import { describe, expect, it } from "vitest";
import { PENDING_RPC_METHODS } from "../_shared/rpc-pending.js";
import { getCliCatalog } from "../cli-catalog.js";
import {
  DEFAULT_SEARCH_LIMIT,
  findCommands,
  MAX_SEARCH_LIMIT,
  searchCommands,
  toCommandListing,
} from "./command-search.js";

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

describe("findCommands", () => {
  it("lists every ordinary command in name order when there is no request", () => {
    const names = findCommands(undefined).map((command) => command.name);

    expect(names).toEqual([...names].sort((left, right) => left.localeCompare(right)));
    expect(names).toContain("worktree list");
    expect(names.some((name) => HIDDEN_NAMES.has(name) || REFUSED_NAMES.has(name))).toBe(false);
  });

  it("includes hidden and refused commands when asked", () => {
    const names = findCommands(undefined, { includeHidden: true, includeRefused: true }).map(
      (command) => command.name,
    );

    expect(names).toEqual(expect.arrayContaining([...HIDDEN_NAMES, ...REFUSED_NAMES]));
  });

  it("returns every match for a request, unbounded, in the order search ranks them", () => {
    const all = findCommands("worktree");

    expect(all.length).toBeGreaterThan(DEFAULT_SEARCH_LIMIT);
    expect(all.slice(0, DEFAULT_SEARCH_LIMIT)).toEqual(searchCommands("worktree"));
  });

  it("lists the runtime methods after the commands, each in name order, when asked", () => {
    const listed = findCommands(undefined, { includeMethods: true });

    const methods = listed.filter((entry) => entry.surface === "rpc").map((entry) => entry.name);
    const firstMethod = listed.findIndex((entry) => entry.surface === "rpc");
    expect(listed.slice(firstMethod).every((entry) => entry.surface === "rpc")).toBe(true);
    expect(methods).toEqual([...methods].sort((left, right) => left.localeCompare(right)));
    expect(methods).toEqual(expect.arrayContaining(["git.diff", ...PENDING_RPC_METHODS]));
  });
});

describe("toCommandListing", () => {
  it("gives the address, summary and class", () => {
    const result = {
      name: "worktree list",
      surface: "cli" as const,
      summary: "List",
      operationClass: "read" as const,
    };

    expect(toCommandListing(result)).toEqual({
      operation: "cli:worktree list",
      summary: "List",
      operationClass: "read",
    });
  });

  it("gives null for an unclassified command", () => {
    const result = {
      name: "worktree list",
      surface: "cli" as const,
      summary: "",
      operationClass: undefined,
    };

    expect(toCommandListing(result).operationClass).toBeNull();
  });

  it("gives a runtime method its rpc address", () => {
    const result = {
      name: "git.diff",
      surface: "rpc" as const,
      summary: "",
      operationClass: undefined,
    };

    expect(toCommandListing(result).operation).toBe("rpc:git.diff");
  });
});
