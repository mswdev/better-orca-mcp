import { describe, expect, it } from "vitest";
import { isBackendOwnedFlag, TARGET_SELECTION_FLAG_NAMES } from "./backend-handling.js";
import type { ClassificationEntry, RuleFlag } from "./classification-row.js";
import { CLASSIFICATION_FAMILIES, CLASSIFICATION_TABLE } from "./classification-table.js";
import { getCliCatalog } from "./cli-catalog.js";
import { findLocalPathFlags } from "./local-path-flags.js";
import { isOperationClass, parseOperationAddress } from "./operation.js";

/**
 * The entry points Orca runs before its argument parser that have no command spec of their own
 * (`src/cli/index.ts`, `src/cli/cli-main.ts`). They are the only rows allowed to name no command.
 */
const PRE_PARSER_ENTRY_POINTS: readonly string[] = ["agent-teams-tmux", "mcp stdio-bridge"];

/**
 * The `read` rows whose flags are still being sorted. The list only shrinks: a row leaves it when
 * its rule lands, and the count below keeps it from growing.
 */
const PENDING_READ_ROWS: readonly string[] = [
  "cli:automations list",
  "cli:automations runs",
  "cli:automations show",
  "cli:automations trigger-options",
  "cli:bot chats",
  "cli:bot google-setup show",
  "cli:bot import sources",
  "cli:bot item list",
  "cli:bot item show",
  "cli:bot list",
  "cli:bot tools",
  "cli:bot work list",
  "cli:browser identity get",
  "cli:browser identity show",
  "cli:calendar get",
  "cli:calendar list",
  "cli:calendar show",
  "cli:calendar suggest-time",
  "cli:computer capabilities",
  "cli:computer list-apps",
  "cli:computer list-windows",
  "cli:computer wait",
  "cli:console",
  "cli:contacts find",
  "cli:diagnostics memory",
  "cli:docs read",
  "cli:drive list",
  "cli:drive search",
  "cli:emulator ax",
  "cli:emulator devices",
  "cli:emulator list",
  "cli:emulator logcat",
  "cli:extension list",
  "cli:full-screenshot",
  "cli:get",
  "cli:gmail search",
  "cli:intercept list",
  "cli:is",
  "cli:jira assignee list",
  "cli:jira comment list",
  "cli:jira connection",
  "cli:jira issue",
  "cli:jira list",
  "cli:jira priority list",
  "cli:jira project fields",
  "cli:jira project list",
  "cli:jira project types",
  "cli:jira search",
  "cli:jira status list",
  "cli:linear issue",
  "cli:linear list",
  "cli:linear list-issues",
  "cli:linear project list",
  "cli:linear search",
  "cli:linear team labels",
  "cli:linear team list",
  "cli:linear team members",
  "cli:linear team states",
  "cli:linear view issues",
  "cli:linear view list",
  "cli:linear view projects",
  "cli:linear view show",
  "cli:mcp list",
  "cli:network",
  "cli:orchestration dispatch-show",
  "cli:orchestration gate-list",
  "cli:orchestration inbox",
  "cli:orchestration request-show",
  "cli:orchestration run-current",
  "cli:orchestration run-list",
  "cli:orchestration run-show",
  "cli:orchestration task-list",
  "cli:orchestration worker-list",
  "cli:orchestration worker-read",
  "cli:orchestration worker-show",
  "cli:pdf",
  "cli:plugin catalog list",
  "cli:plugin list",
  "cli:plugin logs",
  "cli:ports",
  "cli:project list",
  "cli:project setups",
  "cli:reference find",
  "cli:reference list",
  "cli:repo list",
  "cli:repo search-refs",
  "cli:repo show",
  "cli:screenshot",
  "cli:search",
  "cli:sheets read",
  "cli:skills get",
  "cli:skills list",
  "cli:skills show",
  "cli:slack find",
  "cli:snapshot",
  "cli:speech openai-key status",
  "cli:status",
  "cli:tab annotations",
  "cli:tab current",
  "cli:tab list",
  "cli:tab profile list",
  "cli:tab profile show",
  "cli:tab show",
  "cli:terminal list",
  "cli:terminal read",
  "cli:terminal show",
  "cli:terminal wait",
  "cli:terminal-daemon status",
  "cli:webhooks calls",
  "cli:webhooks check",
  "cli:webhooks list",
  "cli:webhooks show",
  "cli:workspace cleanup preview",
  "cli:workspace cleanup report",
  "cli:worktree current",
  "cli:worktree list",
  "cli:worktree ps",
  "cli:worktree show",
];

/** How many rows {@link PENDING_READ_ROWS} may hold. Lower it as rows get their rules. */
const PENDING_READ_ROW_LIMIT = 118;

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

  it("give every read row a rule, except the rows still pending, so no flag of a read command is trusted by default", () => {
    const readRows = CLASSIFICATION_TABLE.filter((row) => row.operationClass === "read");
    const pending = new Set(PENDING_READ_ROWS);

    const unruled = readRows.filter((row) => row.argumentRule === undefined);
    const unlisted = unruled.filter((row) => !pending.has(row.operation));
    const done = PENDING_READ_ROWS.filter(
      (operation) => !unruled.some((row) => row.operation === operation),
    );

    expect(readRows.length).toBeGreaterThan(0);
    expect(unlisted.map((row) => row.operation)).toEqual([]);
    expect(done).toEqual([]);
    expect(PENDING_READ_ROWS.length).toBeLessThanOrEqual(PENDING_READ_ROW_LIMIT);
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
