import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "./_shared/rpc-catalog.js";
import type { RpcMethodEntry } from "./catalog-entry.js";
import { CLASSIFICATION_TABLE, type ClassificationEntry } from "./classification-table.js";

/**
 * Rules every runtime-method row keeps, checked against what Orca declares for the method at the
 * pin. Orca's markers are evidence, not the class: these tests only refuse a class the markers
 * rule out.
 */

const catalog = getRpcCatalog();

/** One runtime-method row with the method it classifies. */
interface ClassifiedMethod {
  readonly row: ClassificationEntry;
  readonly method: RpcMethodEntry | undefined;
}

/** Every runtime-method row, with its method from the catalog. */
const CLASSIFIED: readonly ClassifiedMethod[] = CLASSIFICATION_TABLE.filter((row) =>
  row.operation.startsWith("rpc:"),
).map((row) => ({ row, method: catalog.findMethod(row.operation.slice("rpc:".length)) }));

/** The operations of the rows that match a test. */
function operationsWhere(test: (classified: ClassifiedMethod) => boolean): string[] {
  return CLASSIFIED.filter(test).map(({ row }) => row.operation);
}

/** True when Orca's own declaration says the method writes. */
function isMarkedWriting(method: RpcMethodEntry | undefined): boolean {
  return method?.layoutWrite === true || method?.orchestrationAccess?.kind === "writes";
}

describe("runtime-method rows", () => {
  it("name only methods the pin registers", () => {
    expect(operationsWhere(({ method }) => method === undefined)).toEqual([]);
  });

  it("are never self: the runtime a call reaches is always the named target's", () => {
    expect(operationsWhere(({ row }) => row.operationClass === "self")).toEqual([]);
  });

  it("never read a method Orca marks as writing", () => {
    const misread = operationsWhere(
      ({ row, method }) => isMarkedWriting(method) && row.operationClass === "read",
    );

    expect(misread).toEqual([]);
  });

  it("never read or message a method Orca puts behind more than the workspace permission", () => {
    // Orca refuses these to its narrower callers; the observe and message tiers are narrower.
    const lenient = operationsWhere(
      ({ row, method }) =>
        method?.permission !== "workspace" &&
        (row.operationClass === "read" || row.operationClass === "message"),
    );

    expect(lenient).toEqual([]);
  });

  it("carry no argument rule: each is classed at the strictest its parameters allow", () => {
    // The gate passes no runtime-method arguments to the classifier, so a rule would never apply.
    expect(operationsWhere(({ row }) => row.argumentRule !== undefined)).toEqual([]);
  });

  it("say, for a stream, whether subscribing changes the runtime", () => {
    const unexplained = operationsWhere(
      ({ row, method }) => method?.streaming === true && !/subscrib/i.test(row.reason),
    );

    expect(unexplained).toEqual([]);
  });
});

/** The read rows the independent read audit changed, with the class each now has. */
const READ_AUDIT_CLASSES: Readonly<Record<string, string>> = {
  "rpc:files.unwatch": "write",
  "rpc:terminal.unsubscribe": "write",
  "rpc:repo.hooks": "write",
  "rpc:github.prForBranch": "write",
  "rpc:hostedReview.forBranch": "write",
  "rpc:browser.siteDisplay": "exec",
  "rpc:browser.grab.pickedPresent": "exec",
  "rpc:orchestration.workerShow": "read",
  "rpc:session.tabs.unsubscribe": "write",
  "rpc:session.tabs.unsubscribeAll": "write",
  "rpc:agentSession.unsubscribe": "write",
  "rpc:nativeChat.unsubscribe": "write",
  "rpc:orchestration.workerApprovalsUnsubscribe": "write",
  "rpc:runtime.clientEvents.unsubscribe": "write",
};

/** The row for an operation; fails the test when there is none. */
function rowOf(operation: string): ClassificationEntry {
  const row = CLASSIFICATION_TABLE.find((entry) => entry.operation === operation);
  if (row === undefined) {
    throw new Error(`no row for ${operation}`);
  }
  return row;
}

describe("the rows the independent read audit changed", () => {
  it("keep the class the audit's decision gave each", () => {
    const operations = Object.keys(READ_AUDIT_CLASSES);

    const classes = Object.fromEntries(
      operations.map((operation) => [operation, rowOf(operation).operationClass]),
    );

    expect(classes).toEqual(READ_AUDIT_CLASSES);
  });

  it("give the worker-show method and command the same reason", () => {
    const methodRow = rowOf("rpc:orchestration.workerShow");

    const commandRow = rowOf("cli:orchestration worker-show");

    expect(methodRow.reason).toBe(commandRow.reason);
  });
});
