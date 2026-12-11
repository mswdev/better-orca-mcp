import { describe, expect, it } from "vitest";
import { CLASSIFICATION_TABLE } from "./classification-table.js";
import { isOperationClass, parseOperationAddress } from "./operation.js";

/**
 * Every CLI command marked `destructive: true` in Orca's specs at the pinned release, plus the
 * aliases Orca's `agent-context` lists for them (`account remove`, `artifacts rm`). Copied here
 * because CI has no Orca source. Read from `src/cli/specs/*.ts` in the Orca repository.
 */
const PINNED_DESTRUCTIVE_CLI_COMMANDS: ReadonlySet<string> = new Set([
  "account rm",
  "account remove",
  "artifacts unshare",
  "artifacts delete",
  "artifacts rm",
  "automations remove",
  "cookie delete",
  "storage local clear",
  "storage session clear",
  "tab close",
  "tab profile delete",
  "worktree rm",
  "emulator kill",
  "emulator shutdown",
  "host rm",
  "environment rm",
  "calendar delete",
  "linear relation remove",
  "linear comment delete",
  "environment rollback",
  "environment stop",
  "environment forget",
  "orchestration worker-stop",
  "orchestration worker-release",
  "orchestration reset",
  "pair revoke",
  "plugin catalog rm",
  "profile state rollback",
  "project setup-delete",
  "slack delete",
  "terminal close",
  "terminal-daemon restart",
  "workspace cleanup run",
]);

/**
 * Destructive commands that act on this machine whatever target is named. `self` outranks
 * `destructive`: it is refused wherever `destructive` is, and over HTTP in every tier as well.
 */
const DESTRUCTIVE_SELF_COMMANDS: ReadonlySet<string> = new Set([
  "account rm",
  "account remove",
  "artifacts unshare",
  "artifacts delete",
  "artifacts rm",
  "host rm",
  "environment rm",
  "environment rollback",
  "environment stop",
  "environment forget",
  "pair revoke",
  "profile state rollback",
]);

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

  it("lists every operation once", () => {
    const operations = CLASSIFICATION_TABLE.map((row) => row.operation);

    const duplicates = operations.filter(
      (operation, index) => operations.indexOf(operation) !== index,
    );

    expect(duplicates).toEqual([]);
  });

  it("gives every row a known class and a one-line reason", () => {
    const unfit = CLASSIFICATION_TABLE.filter(
      (row) =>
        !isOperationClass(row.operationClass) || row.reason.trim() === "" || /\n/.test(row.reason),
    );

    expect(unfit).toEqual([]);
  });

  it("classes every destructive-marked command it lists as destructive, or self where it acts here", () => {
    const marked = CLASSIFICATION_TABLE.map((row) => ({
      ...row,
      address: parseOperationAddress(row.operation),
    })).filter(
      (row) =>
        row.address.surface === "cli" && PINNED_DESTRUCTIVE_CLI_COMMANDS.has(row.address.name),
    );

    const wrong = marked.filter(
      (row) =>
        row.operationClass !==
        (DESTRUCTIVE_SELF_COMMANDS.has(row.address.name) ? "self" : "destructive"),
    );

    expect(marked.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it("lists every destructive self command it exempts", () => {
    const listed = new Set(CLASSIFICATION_TABLE.map((row) => row.operation));

    const missing = [...DESTRUCTIVE_SELF_COMMANDS].filter((name) => !listed.has(`cli:${name}`));

    expect(missing).toEqual([]);
  });
});
