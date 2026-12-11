import { describe, expect, it } from "vitest";
import type { CatalogDocument, CliCommandEntry } from "./catalog-entry.js";
import { createCliCatalog, findCliCommand, getCliCatalog } from "./cli-catalog.js";
import { isValidOperationAddress, parseOperationAddress } from "./operation.js";

/** A command entry with every field set, for small hand-written documents. */
function command(name: string, aliases: readonly string[] = []): CliCommandEntry {
  return {
    surface: "cli",
    name,
    aliases: [...aliases],
    order: 0,
    summary: `Summary of ${name}`,
    usage: `orca ${name}`,
    notes: [],
    examples: [],
    argumentMode: "parsed",
    flags: [],
    positionals: [],
    variadicPositional: false,
    hidden: false,
    destructive: false,
    browserPageTarget: false,
    identityFlagRoles: {},
    localOnly: [],
  };
}

/** A document holding the given commands. */
function documentWith(commands: readonly CliCommandEntry[]): CatalogDocument {
  return {
    schemaVersion: 1,
    orca: { version: "9.9.9", tag: "v9.9.9", commit: "0".repeat(40) },
    counts: {
      commands: commands.length,
      aliases: 0,
      hidden: 0,
      destructive: 0,
      localOnly: 0,
      preParserEntryPoints: 1,
    },
    cli: {
      globalFlags: [],
      preParserEntryPoints: [{ name: "mcp stdio-bridge", source: "src/cli/index.ts" }],
      commands: [...commands],
    },
  };
}

describe("createCliCatalog", () => {
  it("finds a command by its name and by an alias", () => {
    const catalog = createCliCatalog(documentWith([command("worktree rm", ["worktree remove"])]));

    expect(catalog.findCommand("worktree rm")?.name).toBe("worktree rm");
    expect(catalog.findCommand("worktree remove")?.name).toBe("worktree rm");
    expect(catalog.findCommand("worktree")).toBeUndefined();
    expect(catalog.names).toEqual(["worktree remove", "worktree rm"]);
  });

  it("finds a pre-parser entry point that has no spec", () => {
    const catalog = createCliCatalog(documentWith([]));

    expect(catalog.findPreParserEntryPoint("mcp stdio-bridge")?.source).toBe("src/cli/index.ts");
    expect(catalog.findPreParserEntryPoint("mcp list")).toBeUndefined();
  });

  it("refuses two commands that answer to the same name", () => {
    const document = documentWith([
      command("worktree rm"),
      command("worktree delete", ["worktree rm"]),
    ]);

    expect(() => createCliCatalog(document)).toThrow(/Two catalog commands answer to worktree rm/);
  });

  it("refuses a document that breaks the schema", () => {
    expect(() => createCliCatalog({ schemaVersion: 2 })).toThrow();
  });
});

describe("the checked-in catalog", () => {
  it("matches the pinned release and its counts", () => {
    const { document } = getCliCatalog();

    expect(document.counts.commands).toBe(document.cli.commands.length);
    expect(document.orca.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("names every command and alias with a valid operation address", () => {
    const invalid = getCliCatalog().names.filter(
      (name) => !isValidOperationAddress({ surface: "cli", name }),
    );

    expect(invalid).toEqual([]);
  });
});

describe("findCliCommand", () => {
  it("finds a CLI operation's command", () => {
    expect(findCliCommand(parseOperationAddress("cli:worktree list"))?.name).toBe("worktree list");
  });

  it("finds nothing for a runtime method", () => {
    expect(findCliCommand(parseOperationAddress("rpc:git.diff"))).toBeUndefined();
  });
});
