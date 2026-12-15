import { describe, expect, it } from "vitest";
import { isBackendOwnedFlag, TARGET_SELECTION_FLAG_NAMES } from "./backend-handling.js";
import type { ClassificationEntry, RuleFlag } from "./classification-row.js";
import {
  CLASSIFICATION_FAMILIES,
  CLASSIFICATION_TABLE,
  RPC_CLASSIFICATION_FAMILIES,
} from "./classification-table.js";
import { getCliCatalog } from "./cli-catalog.js";
import { findLocalPathFlags } from "./local-path-flags.js";
import { isOperationClass, parseOperationAddress } from "./operation.js";

/**
 * The entry points Orca runs before its argument parser that have no command spec of their own
 * (`src/cli/index.ts`, `src/cli/cli-main.ts`). They are the only rows allowed to name no command.
 */
const PRE_PARSER_ENTRY_POINTS: readonly string[] = ["agent-teams-tmux", "mcp stdio-bridge"];

/** A flag reason names the Orca source it was checked against: a TypeScript file. */
const NAMES_ORCA_SOURCE = /[A-Za-z0-9_-]+\.ts\b/;

const catalog = getCliCatalog();

/** The class the table gives a CLI command path or alias, if any. */
function classOf(name: string): string | undefined {
  return CLASSIFICATION_TABLE.find((row) => row.operation === `cli:${name}`)?.operationClass;
}

/** The table's row for a CLI command path or alias, if any. */
function rowOf(name: string) {
  return CLASSIFICATION_TABLE.find((row) => row.operation === `cli:${name}`);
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

  it("orders its rows by family, CLI families first, then by operation", () => {
    const families = [...CLASSIFICATION_FAMILIES, ...RPC_CLASSIFICATION_FAMILIES];
    const expected = families.flatMap((family) => family.rows.map((row) => row.operation).sort());

    for (const list of [CLASSIFICATION_FAMILIES, RPC_CLASSIFICATION_FAMILIES]) {
      const names = list.map((family) => family.name);
      expect(names).toEqual([...names].sort());
    }
    expect(CLASSIFICATION_TABLE.map((row) => row.operation)).toEqual(expected);
  });

  it("keeps each surface's rows in its own families", () => {
    const misplaced = [
      ...CLASSIFICATION_FAMILIES.flatMap((family) =>
        family.rows.filter((row) => !row.operation.startsWith("cli:")),
      ),
      ...RPC_CLASSIFICATION_FAMILIES.flatMap((family) =>
        family.rows.filter((row) => !row.operation.startsWith("rpc:")),
      ),
    ];

    expect(misplaced.map((row) => row.operation)).toEqual([]);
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

/** Every flag a row's rule names, plain first. */
function ruleFlagsOf(row: ClassificationEntry): readonly RuleFlag[] {
  return [...(row.argumentRule?.plainFlags ?? []), ...(row.argumentRule?.otherFlags ?? [])];
}

/** The canonical command a row names. */
function commandNameOf(row: ClassificationEntry): string {
  const name = parseOperationAddress(row.operation).name;
  return catalog.findCommand(name)?.name ?? name;
}

describe("argument rules", () => {
  const ruled = CLASSIFICATION_TABLE.filter((row) => row.argumentRule !== undefined);

  it("requires only plain flags, and only in rules of rows that need one", () => {
    const requiring = ruled.filter((row) => row.argumentRule?.requiresOneOf !== undefined);

    const wrong = requiring.filter((row) => {
      const plain = new Set(row.argumentRule?.plainFlags.map((flag) => flag.name));
      const required = row.argumentRule?.requiresOneOf ?? [];
      return required.length === 0 || required.some((name) => !plain.has(name));
    });

    expect(requiring.map((row) => row.operation)).toEqual(["cli:search"]);
    expect(wrong.map((row) => row.operation)).toEqual([]);
  });

  it("limits the values only of plain flags", () => {
    const limitedOthers = CLASSIFICATION_TABLE.flatMap(
      (row) => row.argumentRule?.otherFlags.filter((flag) => flag.plainValue !== undefined) ?? [],
    );

    expect(limitedOthers).toEqual([]);
  });

  it("give every message row a rule, so no flag of a message command is trusted by default", () => {
    const messageRows = CLASSIFICATION_TABLE.filter((row) => row.operationClass === "message");

    const unruled = messageRows.filter((row) => row.argumentRule === undefined);

    expect(messageRows.length).toBeGreaterThan(0);
    expect(unruled.map((row) => row.operation)).toEqual([]);
  });

  it("give every read row a rule, so no flag of a read command is trusted by default", () => {
    // Runtime-method rows carry no rule: a method is classed at the strictest class its parameters
    // allow. The parameter-reach table reviews every switch of a read method and every parameter
    // whose name says it selects, names a path, carries a secret or names a command; other
    // parameters (ids, cursors, limits, queries) are not reviewed one by one.
    const readRows = CLASSIFICATION_TABLE.filter(
      (row) => row.operationClass === "read" && row.operation.startsWith("cli:"),
    );

    const unruled = readRows.filter((row) => row.argumentRule === undefined);

    expect(readRows.length).toBeGreaterThan(0);
    expect(unruled.map((row) => row.operation)).toEqual([]);
  });

  it("sort every flag of the command at the pin into plain or not, once each", () => {
    const mismatched = ruled.filter((row) => {
      const command = catalog.findCommand(parseOperationAddress(row.operation).name);
      const rule = row.argumentRule;
      const listed = [...(rule?.plainFlags ?? []), ...(rule?.otherFlags ?? [])].map((f) => f.name);
      const expected = (command?.flags ?? []).map((flag) => flag.name);
      return (
        listed.length !== new Set(listed).size ||
        [...listed].sort().join() !== expected.sort().join()
      );
    });

    expect(ruled.length).toBeGreaterThan(0);
    expect(mismatched.map((row) => row.operation)).toEqual([]);
  });

  it("give every flag a one-line reason that names the Orca source", () => {
    const flags = ruled.flatMap((row) =>
      ruleFlagsOf(row).map((flag) => ({ operation: row.operation, ...flag })),
    );

    const unexplained = flags.filter(
      (flag) =>
        flag.reason.trim() === "" ||
        flag.reason.includes("\n") ||
        !NAMES_ORCA_SOURCE.test(flag.reason),
    );

    expect(unexplained.map((flag) => `${flag.operation} --${flag.name}`)).toEqual([]);
  });

  it("never make plain a flag the backend sets or refuses, or one the CLI opens as a path here", () => {
    const wrong = ruled.flatMap((row) => {
      const command = commandNameOf(row);
      const localPaths = findLocalPathFlags(command).map((path) => path.flag);
      return (row.argumentRule?.plainFlags ?? [])
        .filter(
          (flag) =>
            TARGET_SELECTION_FLAG_NAMES.includes(flag.name) ||
            isBackendOwnedFlag(command, flag.name) ||
            localPaths.includes(flag.name),
        )
        .map((flag) => `${row.operation} --${flag.name}`);
    });

    expect(wrong).toEqual([]);
  });

  it("name a stricter class than the row's for calls that are not plain", () => {
    const lenient = ruled.filter((row) => {
      const otherwise = row.argumentRule?.otherwise;
      return otherwise === row.operationClass || otherwise === "read" || otherwise === "message";
    });

    expect(lenient.map((row) => row.operation)).toEqual([]);
  });

  it("give every alias its canonical command's rule", () => {
    const mismatched = catalog.commands
      .flatMap((command) => command.aliases.map((alias) => ({ alias, canonical: command.name })))
      .filter(
        ({ alias, canonical }) => rowOf(alias)?.argumentRule !== rowOf(canonical)?.argumentRule,
      );

    expect(mismatched).toEqual([]);
  });
});

describe("the line between caller code and a named removal", () => {
  /** The class the table gives an operation address, if any. */
  function classAt(operation: string): string | undefined {
    return CLASSIFICATION_TABLE.find((row) => row.operation === operation)?.operationClass;
  }

  it("classes JavaScript the caller writes as exec, on both surfaces", () => {
    const operations = ["cli:eval", "cli:wait", "rpc:browser.eval", "rpc:browser.wait"];

    expect(operations.map(classAt)).toEqual(["exec", "exec", "exec", "exec"]);
  });

  it("classes a structured command that can clear or expire a sign-in as destructive", () => {
    const operations = ["cli:exec", "cli:cookie set", "rpc:browser.exec", "rpc:browser.cookie.set"];

    expect(operations.map(classAt)).toEqual([
      "destructive",
      "destructive",
      "destructive",
      "destructive",
    ]);
  });

  it("classes a list of paused requests, whose headers carry sign-ins, as admin", () => {
    expect([classAt("cli:intercept list"), classAt("rpc:browser.intercept.list")]).toEqual([
      "admin",
      "admin",
    ]);
  });
});
