import { describe, expect, it } from "vitest";
import { CLASSIFICATION_FAMILIES, CLASSIFICATION_TABLE } from "./classification-table.js";
import { getCliCatalog } from "./cli-catalog.js";
import { isOperationClass, parseOperationAddress } from "./operation.js";

/**
 * The entry points Orca runs before its argument parser that have no command spec of their own
 * (`src/cli/index.ts`, `src/cli/cli-main.ts`). They are the only rows allowed to name no command.
 */
const PRE_PARSER_ENTRY_POINTS: readonly string[] = ["agent-teams-tmux", "mcp stdio-bridge"];

const catalog = getCliCatalog();

/** The class the table gives a CLI command path or alias, if any. */
function classOf(name: string): string | undefined {
  return CLASSIFICATION_TABLE.find((row) => row.operation === `cli:${name}`)?.operationClass;
}

/** The CLI names the table classifies. */
function classifiedNames(): string[] {
  return CLASSIFICATION_TABLE.map((row) => parseOperationAddress(row.operation))
    .filter((address) => address.surface === "cli")
    .map((address) => address.name);
}

describe("CLASSIFICATION_TABLE", () => {
  it("holds only well-formed addresses", () => {
    const malformed = CLASSIFICATION_TABLE.filter((row) => {
      try {
        parseOperationAddress(row.operation);
        return false;
      } catch {
        return true;
      }
    });

    expect(malformed).toEqual([]);
  });

  it("lists every operation in one family only", () => {
    const families = new Map<string, string[]>();
    for (const family of CLASSIFICATION_FAMILIES) {
      for (const row of family.rows) {
        families.set(row.operation, [...(families.get(row.operation) ?? []), family.name]);
      }
    }

    const duplicates = [...families].filter(([, names]) => names.length > 1);

    expect(duplicates).toEqual([]);
  });

  it("gives every row a known class, a one-line reason and an Orca source", () => {
    const unfit = CLASSIFICATION_TABLE.filter(
      (row) =>
        !isOperationClass(row.operationClass) ||
        row.reason.trim() === "" ||
        /\n/.test(row.reason) ||
        !row.source.includes("src/") ||
        /\n/.test(row.source),
    );

    expect(unfit).toEqual([]);
  });

  it("orders its rows by family, then by operation", () => {
    const names = CLASSIFICATION_FAMILIES.map((family) => family.name);
    const expected = CLASSIFICATION_FAMILIES.flatMap((family) =>
      family.rows.map((row) => row.operation).sort(),
    );

    expect(names).toEqual([...names].sort());
    expect(CLASSIFICATION_TABLE.map((row) => row.operation)).toEqual(expected);
  });

  it("classes every command path, alias and pre-parser entry point at the pin (default deny)", () => {
    const names = [...catalog.names, ...PRE_PARSER_ENTRY_POINTS];

    const unclassified = names.filter((name) => classOf(name) === undefined);

    expect(unclassified).toEqual([]);
  });

  it("names no command the pinned catalog lacks, except the pre-parser entry points", () => {
    const known = new Set([...catalog.names, ...PRE_PARSER_ENTRY_POINTS]);

    const stale = classifiedNames().filter((name) => !known.has(name));

    expect(stale).toEqual([]);
  });

  it("lists exactly the pre-parser entry points the catalog records without a spec", () => {
    const recorded = catalog.document.cli.preParserEntryPoints.map((point) => point.name);

    expect(recorded.filter((name) => catalog.findCommand(name) === undefined)).toEqual(
      PRE_PARSER_ENTRY_POINTS,
    );
  });

  it("gives every alias its canonical command's class", () => {
    const aliases = catalog.commands.flatMap((command) =>
      command.aliases.map((alias) => ({ alias, canonical: command.name })),
    );

    const mismatched = aliases.filter(
      ({ alias, canonical }) => classOf(alias) !== classOf(canonical),
    );

    expect(aliases.length).toBeGreaterThan(0);
    expect(mismatched).toEqual([]);
  });

  it("classes every command the catalog marks local-only as self", () => {
    const localOnly = catalog.commands.filter((command) => command.localOnly.length > 0);

    const notSelf = localOnly.filter((command) => classOf(command.name) !== "self");

    expect(localOnly.length).toBeGreaterThan(0);
    expect(notSelf.map((command) => command.name)).toEqual([]);
  });

  it("classes every command Orca marks destructive as destructive, or self where it acts here", () => {
    const marked = catalog.commands.filter((command) => command.destructive);

    const wrong = marked.filter((command) => {
      const operationClass = classOf(command.name);
      return operationClass !== "destructive" && operationClass !== "self";
    });

    expect(marked.length).toBeGreaterThan(0);
    expect(wrong.map((command) => command.name)).toEqual([]);
  });
});
