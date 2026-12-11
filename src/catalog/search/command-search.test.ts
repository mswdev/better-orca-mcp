import { describe, expect, it } from "vitest";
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
      summary: "List Orca-managed worktrees",
      operationClass: "read",
    });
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

    expect(bridge).toEqual([{ name: "mcp stdio-bridge", summary: "", operationClass: "self" }]);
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
});

describe("toCommandListing", () => {
  it("gives the address, summary and class", () => {
    const result = { name: "worktree list", summary: "List", operationClass: "read" as const };

    expect(toCommandListing(result)).toEqual({
      operation: "cli:worktree list",
      summary: "List",
      operationClass: "read",
    });
  });

  it("gives null for an unclassified command", () => {
    const result = { name: "worktree list", summary: "", operationClass: undefined };

    expect(toCommandListing(result).operationClass).toBeNull();
  });
});
