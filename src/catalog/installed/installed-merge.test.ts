import { describe, expect, it } from "vitest";
import type { ClassificationLookup } from "../classification.js";
import { getCliCatalog } from "../cli-catalog.js";
import recorded from "./fixtures/agent-context-1.4.302.json" with { type: "json" };
import { type InstalledCommand, mergeInstalledCatalog } from "./installed-merge.js";

const pinned = getCliCatalog();

/** The recorded output with its command list replaced. */
function withCommands(commands: readonly object[]): object {
  return { ...recorded, commandCount: commands.length, commands };
}

/** The merged entry for a name. */
function entryFor(commands: readonly InstalledCommand[], name: string) {
  return commands.find((command) => command.name === name);
}

/** The names with a status. */
function namesWith(commands: readonly InstalledCommand[], status: InstalledCommand["status"]) {
  return commands.filter((command) => command.status === status).map((command) => command.name);
}

describe("mergeInstalledCatalog against the CLI recorded at the pin", () => {
  const { commands } = mergeInstalledCatalog(pinned, recorded);

  it("finds every listed command available and nothing new", () => {
    expect(namesWith(commands, "available")).toHaveLength(recorded.commands.length);
    expect(namesWith(commands, "unclassified")).toEqual([]);
    expect(namesWith(commands, "unavailable")).toEqual([]);
  });

  it("leaves hidden commands and pre-parser entry points unlisted, not unavailable", () => {
    const hidden = pinned.commands
      .filter((command) => command.hidden)
      .map((command) => command.name);
    const entryPoints = pinned.document.cli.preParserEntryPoints.map((entry) => entry.name);

    expect(namesWith(commands, "unlisted")).toEqual([...hidden, ...entryPoints].sort());
  });

  it("lists each command once, sorted by name, with its class", () => {
    const names = commands.map((command) => command.name);

    expect(names).toEqual([...new Set(names)].sort());
    expect(entryFor(commands, "worktree rm")?.operationClass).toBe("destructive");
  });
});

describe("mergeInstalledCatalog with drift", () => {
  const listed = recorded.commands.filter((command) => command.command !== "worktree list");
  const renamed = { command: "worktree delete", aliases: [["worktree", "rm"]], summary: "Gone" };
  const added = { command: "worktree teleport", aliases: [], summary: "New in a later Orca" };
  const drifted = withCommands([
    ...listed.filter((command) => command.command !== "worktree rm"),
    renamed,
    added,
  ]);
  const { commands } = mergeInstalledCatalog(pinned, drifted);

  it("marks a command the pin lacks as unclassified, with no class", () => {
    expect(entryFor(commands, "worktree teleport")).toEqual({
      name: "worktree teleport",
      status: "unclassified",
      summary: "New in a later Orca",
      operationClass: undefined,
    });
  });

  it("marks a visible pinned command the CLI lacks as unavailable", () => {
    expect(entryFor(commands, "worktree list")).toEqual({
      name: "worktree list",
      status: "unavailable",
      summary: "List Orca-managed worktrees",
      operationClass: "read",
    });
  });

  it("matches a renamed command to the pin through its aliases", () => {
    expect(entryFor(commands, "worktree rm")?.status).toBe("available");
    expect(entryFor(commands, "worktree delete")).toBeUndefined();
  });

  it("lists a command once when the CLI lists it and an alias apart", () => {
    const alias = { command: "worktree remove", aliases: [], summary: "Same command" };

    const merged = mergeInstalledCatalog(pinned, withCommands([...recorded.commands, alias]));

    expect(namesWith(merged.commands, "available")).toHaveLength(recorded.commands.length);
  });
});

describe("mergeInstalledCatalog inputs", () => {
  it("reads classes through the lookup it is given", () => {
    const lookup: ClassificationLookup = {
      lookup: () => undefined,
      argumentRule: () => undefined,
    };

    const { commands } = mergeInstalledCatalog(pinned, recorded, lookup);

    expect(commands.every((command) => command.operationClass === undefined)).toBe(true);
  });

  it("refuses output of another schema version, naming the field", () => {
    expect(() => mergeInstalledCatalog(pinned, { ...recorded, schemaVersion: 2 })).toThrow(
      /check schemaVersion/,
    );
  });

  it("refuses output that is not an object", () => {
    expect(() => mergeInstalledCatalog(pinned, "not json output")).toThrow(/check \(root\)/);
  });
});
