import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildCatalogDocument,
  findHandlerMismatches,
  serializeCatalogDocument,
} from "./catalog-document.js";
import { buildCommandEntries } from "./command-entries.js";
import { loadOrcaModules, type OrcaModules } from "./orca-modules.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_ORCA = join(HERE, "fixtures", "synthetic-orca");
const NODE_MODULES = resolve(HERE, "..", "..", "node_modules");
const RELEASE = { version: "9.9.9", tag: "v9.9.9", commit: "0".repeat(40) };
const FINDINGS = { refusing: new Set<string>(), preParser: new Set(["claude-teams"]) };
const PRE_PARSER = [
  { name: "mcp stdio-bridge", source: "src/cli/index.ts" },
  { name: "agent-teams-tmux", source: "src/cli/cli-main.ts" },
];

let modules: OrcaModules;

beforeAll(async () => {
  modules = await loadOrcaModules(SYNTHETIC_ORCA, NODE_MODULES);
});

/** Builds the synthetic document. */
function buildDocument() {
  const commands = buildCommandEntries(modules, FINDINGS);
  return buildCatalogDocument({
    release: RELEASE,
    modules,
    commands,
    preParserEntryPoints: PRE_PARSER,
  });
}

describe("buildCatalogDocument", () => {
  it("counts commands, aliases, hidden, destructive and local-only entries", () => {
    const document = buildDocument();

    expect(document.counts).toEqual({
      commands: 4,
      aliases: 1,
      hidden: 1,
      destructive: 1,
      localOnly: 2,
      preParserEntryPoints: 2,
    });
    expect(document.orca).toEqual(RELEASE);
  });

  it("records the global flags once, sorted, and the spec-less entry points sorted", () => {
    const document = buildDocument();

    expect(document.cli.globalFlags).toEqual([
      { name: "environment", takesValue: true, repeatable: false },
      { name: "help", takesValue: false, repeatable: false },
      { name: "json", takesValue: false, repeatable: false },
      { name: "pairing-code", takesValue: true, repeatable: false },
    ]);
    expect(document.cli.preParserEntryPoints.map((entry) => entry.name)).toEqual([
      "agent-teams-tmux",
      "mcp stdio-bridge",
    ]);
  });

  it("refuses a document that breaks its schema", () => {
    const commands = buildCommandEntries(modules, FINDINGS).map((entry) => ({
      ...entry,
      name: "",
    }));

    expect(() =>
      buildCatalogDocument({ release: RELEASE, modules, commands, preParserEntryPoints: [] }),
    ).toThrow();
  });
});

describe("serializeCatalogDocument", () => {
  it("gives the same text for the same data, with a final newline", () => {
    const first = serializeCatalogDocument(buildDocument());

    const second = serializeCatalogDocument(buildDocument());

    expect(second).toBe(first);
    expect(first.endsWith("}\n")).toBe(true);
    expect(first).toContain('\n  "schemaVersion": 1,');
  });
});

describe("findHandlerMismatches", () => {
  it("finds nothing when every spec has a handler", () => {
    expect(findHandlerMismatches(modules)).toEqual([]);
  });

  it("names specs without a handler and handlers without a spec", () => {
    const groups = [{ name: "only", keys: ["account list", "ghost"], module: "src/x.ts" }];

    const mismatches = findHandlerMismatches({ ...modules, handlerGroups: groups });

    expect(mismatches).toEqual(["claude-teams", "ghost", "sheets read", "worktree rm"]);
  });
});
