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
