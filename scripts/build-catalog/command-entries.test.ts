import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildCommandEntries, compareCodeUnits } from "./command-entries.js";
import { loadOrcaModules, type OrcaModules } from "./orca-modules.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_ORCA = join(HERE, "fixtures", "synthetic-orca");
const NODE_MODULES = resolve(HERE, "..", "..", "node_modules");
const NO_FINDINGS = { refusing: new Set<string>(), preParser: new Set<string>() };

let modules: OrcaModules;

beforeAll(async () => {
  modules = await loadOrcaModules(SYNTHETIC_ORCA, NODE_MODULES);
});

/** The entry for one command. */
function entryNamed(name: string, findings = NO_FINDINGS) {
  const entry = buildCommandEntries(modules, findings).find((candidate) => candidate.name === name);
  if (entry === undefined) {
    throw new Error(`no entry for ${name}`);
  }
  return entry;
}

describe("compareCodeUnits", () => {
  it("orders by code unit, not by locale", () => {
    const words = ["b", "B", "a", "a"];

    const sorted = [...words].sort(compareCodeUnits);

    expect(sorted).toEqual(["B", "a", "a", "b"]);
  });
});

describe("buildCommandEntries", () => {
  it("sorts entries by name and keeps Orca's registration order", () => {
    const entries = buildCommandEntries(modules, NO_FINDINGS);

    expect(entries.map((entry) => [entry.name, entry.order])).toEqual([
      ["account list", 1],
      ["claude-teams", 3],
      ["sheets read", 2],
      ["worktree rm", 0],
    ]);
  });

  it("records path, aliases, texts and Orca's markers", () => {
    const entry = entryNamed("worktree rm");

    expect(entry).toMatchObject({
      surface: "cli",
      aliases: ["worktree remove"],
      summary: "Remove a worktree",
      usage: "orca worktree rm <worktree>",
      notes: [],
      examples: ["orca worktree rm feature-a --json"],
      argumentMode: "parsed",
      positionals: ["worktree"],
      variadicPositional: false,
      hidden: false,
      destructive: true,
      browserPageTarget: false,
      identityFlagRoles: {},
      localOnly: [],
    });
  });

  it("lists the command's own flags without the global ones, sorted", () => {
    const entry = entryNamed("worktree rm");

    expect(entry.flags).toEqual([
      { name: "force", takesValue: false, repeatable: false },
      { name: "worktree", takesValue: true, repeatable: false },
    ]);
  });

  it("applies per-command switch and value overrides, repeats and the page flag", () => {
    const entry = entryNamed("sheets read");

    expect(entry.flags).toEqual([
      { name: "label", takesValue: true, repeatable: true },
      { name: "page", takesValue: true, repeatable: false },
      { name: "pretty", takesValue: false, repeatable: false },
      { name: "tab", takesValue: true, repeatable: false },
    ]);
    expect(entry).toMatchObject({
      hidden: true,
      browserPageTarget: true,
      variadicPositional: true,
      identityFlagRoles: { from: "caller", terminal: "target" },
    });
  });

  it("lists a passthrough command's declared flags", () => {
    const entry = entryNamed("claude-teams");

    expect(entry.argumentMode).toBe("passthrough");
    expect(entry.flags).toEqual([{ name: "model", takesValue: true, repeatable: false }]);
  });

  it("records every reason a command is local-only", () => {
    const findings = {
      refusing: new Set(["account list"]),
      preParser: new Set(["claude-teams"]),
    };

    expect(entryNamed("account list", findings).localOnly).toEqual([
      "ignores-remote-selection",
      "refuses-remote-selection",
    ]);
    expect(entryNamed("claude-teams", findings).localOnly).toEqual(["pre-parser"]);
  });

  it("refuses an identity role it does not know", () => {
    const strange = {
      ...modules,
      commandSpecs: [{ ...modules.commandSpecs[0], identityFlagRoles: { from: "someone" } }],
    };

    expect(() => buildCommandEntries(strange, NO_FINDINGS)).toThrow(/identity flag role/);
  });
});
