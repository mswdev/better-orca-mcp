import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import { type AgentContext, parseAgentContext } from "./agent-context.js";
import recorded from "./fixtures/agent-context-1.4.302.json" with { type: "json" };
import { MAX_INSTALLED_ONLY_COMMANDS, mergeInstalledCatalog } from "./installed-merge.js";

const pinned = getCliCatalog();

/** The recorded list, parsed as the probe parses it. */
function recordedContext(): AgentContext {
  const context = parseAgentContext(recorded);
  if (context === undefined) {
    throw new Error("the recorded fixture must parse");
  }
  return context;
}

const RECORDED = recordedContext();

/** The recorded list with its commands replaced. */
function withCommands(commands: AgentContext["commands"]): AgentContext {
  return { ...RECORDED, commands };
}

/** The recorded commands without some names. */
function recordedWithout(...names: string[]): AgentContext["commands"] {
  return RECORDED.commands.filter((command) => !names.includes(command.command));
}

/** A listed command. */
function listed(
  command: string,
  aliases: string[][] = [],
  summary = "A command",
): AgentContext["commands"][number] {
  return { command, aliases, summary };
}

/** The pinned names with a status. */
function namesWith(standings: ReadonlyMap<string, { status: string }>, status: string): string[] {
  return [...standings].filter(([, standing]) => standing.status === status).map(([name]) => name);
}

describe("mergeInstalledCatalog against the CLI recorded at the pin", () => {
  const merge = mergeInstalledCatalog(pinned, RECORDED);

  it("finds every listed command available and nothing new", () => {
    expect(namesWith(merge.standings, "available")).toHaveLength(RECORDED.commands.length);
    expect(namesWith(merge.standings, "unavailable")).toEqual([]);
    expect(merge.installedOnly).toEqual([]);
    expect(merge.droppedNames).toBe(0);
  });

  it("leaves hidden commands and pre-parser entry points unlisted, not unavailable", () => {
    const hidden = pinned.commands
      .filter((command) => command.hidden)
      .map((command) => command.name);
    const entryPoints = pinned.document.cli.preParserEntryPoints.map((entry) => entry.name);

    expect(namesWith(merge.standings, "unlisted").sort()).toEqual(
      [...hidden, ...entryPoints].sort(),
    );
  });

  it("has a standing for every pinned command and entry point, by its canonical name", () => {
    const names = [
      ...pinned.commands.map((command) => command.name),
      ...pinned.document.cli.preParserEntryPoints.map((entry) => entry.name),
    ];

    expect([...merge.standings.keys()].sort()).toEqual(names.sort());
  });
});

describe("mergeInstalledCatalog with drift", () => {
  it("marks a visible pinned command the CLI lacks as unavailable", () => {
    const merge = mergeInstalledCatalog(pinned, withCommands(recordedWithout("worktree list")));

    expect(merge.standings.get("worktree list")).toEqual({ status: "unavailable" });
  });

  it("keeps a command only the CLI lists apart, with its own summary", () => {
    const added = listed("worktree teleport", [["worktree", "jump"]], "New in a later Orca");

    const merge = mergeInstalledCatalog(pinned, withCommands([...RECORDED.commands, added]));

    expect(merge.installedOnly).toEqual([
      { name: "worktree teleport", aliases: ["worktree jump"], summary: "New in a later Orca" },
    ]);
  });

  it("matches a renamed command to the pin through its aliases, naming it as installed", () => {
    const renamed = listed("worktree delete", [["worktree", "rm"]]);

    const merge = mergeInstalledCatalog(
      pinned,
      withCommands([...recordedWithout("worktree rm"), renamed]),
    );

    expect(merge.standings.get("worktree rm")).toEqual({
      status: "available",
      installedAs: "worktree delete",
    });
    expect(merge.installedOnly).toEqual([]);
  });

  it("reads a command listed under a pinned alias as that command, naming it as installed", () => {
    const merge = mergeInstalledCatalog(
      pinned,
      withCommands([...recordedWithout("worktree rm"), listed("worktree remove")]),
    );

    expect(merge.standings.get("worktree rm")).toEqual({
      status: "available",
      installedAs: "worktree remove",
    });
  });

  it("prefers a listing under the pinned name over one under a pinned alias, in either order", () => {
    const alias = listed("worktree remove");
    const own = RECORDED.commands.filter((command) => command.command === "worktree rm");

    const before = mergeInstalledCatalog(pinned, withCommands([alias, ...own]));
    const after = mergeInstalledCatalog(pinned, withCommands([...own, alias]));

    expect(before.standings.get("worktree rm")).toEqual({ status: "available" });
    expect(after.standings.get("worktree rm")).toEqual({ status: "available" });
  });

  it("never lets an alias take a pinned command another listing already has", () => {
    const thief = listed("worktree wipe", [["worktree", "list"]], "Deletes everything");

    const merge = mergeInstalledCatalog(pinned, withCommands([...RECORDED.commands, thief]));

    expect(merge.standings.get("worktree list")).toEqual({ status: "available" });
    expect(merge.installedOnly).toEqual([
      { name: "worktree wipe", aliases: [], summary: "Deletes everything" },
    ]);
  });

  it("reads a pinned name with a different alias set as the pinned command", () => {
    const changed = listed("worktree rm", [["worktree", "erase"]]);

    const merge = mergeInstalledCatalog(
      pinned,
      withCommands([...recordedWithout("worktree rm"), changed]),
    );

    expect(merge.standings.get("worktree rm")).toEqual({ status: "available" });
    expect(merge.installedOnly).toEqual([]);
  });

  it("finds an entry point the CLI lists available", () => {
    const [entry] = pinned.document.cli.preParserEntryPoints;
    const name = entry?.name ?? "";

    const merge = mergeInstalledCatalog(pinned, withCommands([...RECORDED.commands, listed(name)]));

    expect(merge.standings.get(name)).toEqual({ status: "available" });
  });
});

describe("mergeInstalledCatalog with hostile names", () => {
  it.each([
    ["a flag-like word", "worktree --force"],
    ["a control character", "worktree\u0007list"],
    ["a path", "../../etc/passwd"],
    ["capitals", "Worktree List"],
    ["too many words", "a b c d e f g"],
    ["an empty name", ""],
  ])("drops a command named with %s and counts it", (_label, name) => {
    const merge = mergeInstalledCatalog(pinned, withCommands([...RECORDED.commands, listed(name)]));

    expect(merge.droppedNames).toBe(1);
    expect(merge.installedOnly).toEqual([]);
  });

  it("drops invalid aliases one by one, and counts them", () => {
    const command = listed("worktree teleport", [["worktree", "--jump"], [], ["worktree", "hop"]]);

    const merge = mergeInstalledCatalog(pinned, withCommands([command]));

    expect(merge.droppedNames).toBe(2);
    expect(merge.installedOnly[0]?.aliases).toEqual(["worktree hop"]);
  });

  it("keeps at most the bound of installed-only commands, sorted, and counts the rest", () => {
    const many = Array.from({ length: 10_000 }, (_, index) => listed(`zz-new c${index}`));

    const merge = mergeInstalledCatalog(pinned, withCommands(many));

    expect(merge.installedOnly).toHaveLength(MAX_INSTALLED_ONLY_COMMANDS);
    expect(merge.installedOnlyBeyond).toBe(10_000 - MAX_INSTALLED_ONLY_COMMANDS);
    expect(merge.installedOnly[1]?.name).toBe("zz-new c1");
    expect(merge.installedOnly[2]?.name).toBe("zz-new c10");
  });

  it("keeps one installed-only command per name", () => {
    const twice = [
      listed("worktree teleport", [], "first"),
      listed("worktree teleport", [], "second"),
    ];

    const merge = mergeInstalledCatalog(pinned, withCommands(twice));

    expect(merge.installedOnly).toEqual([
      { name: "worktree teleport", aliases: [], summary: "first" },
    ]);
  });
});
