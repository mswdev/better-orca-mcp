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

/** The runtime-method rows whose argument rule was reviewed, parameter by parameter. */
const REVIEWED_PARAMETER_RULES = ["rpc:agentSession.respondToQuestion"];

/** A reason names an Orca source file. */
const NAMES_ORCA_SOURCE = /[A-Za-z0-9_-]+\.ts\b/;

/** A JSON Schema node, as far as these tests read one. */
interface SchemaNode {
  readonly type?: string;
  readonly properties?: Readonly<Record<string, SchemaNode>>;
  readonly items?: SchemaNode;
}

/**
 * Every leaf path a JSON Schema declares, in the form argument rules write them: property names
 * joined by `.`, with `[]` for a list's elements.
 */
function leafPaths(schema: unknown, prefix = ""): string[] {
  const node = schema as SchemaNode;
  if (node.type === "object" && node.properties !== undefined) {
    return Object.entries(node.properties).flatMap(([key, child]) =>
      leafPaths(child, prefix === "" ? key : `${prefix}.${key}`),
    );
  }
  if (node.type === "array" && node.items !== undefined) {
    return leafPaths(node.items, `${prefix}[]`);
  }
  return [prefix];
}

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

  it("carry an argument rule only where one was reviewed; every other is classed at the strictest its parameters allow", () => {
    expect(operationsWhere(({ row }) => row.argumentRule !== undefined)).toEqual(
      REVIEWED_PARAMETER_RULES,
    );
  });

  it("decide a reviewed rule by parameter paths, never by flags", () => {
    const wrong = operationsWhere(({ row }) => {
      const rule = row.argumentRule;
      const hasFlags = (rule?.plainFlags.length ?? 0) + (rule?.otherFlags.length ?? 0) > 0;
      return rule !== undefined && (hasFlags || rule.parameters === undefined);
    });

    expect(wrong).toEqual([]);
  });

  it("sort every parameter path of the method at the pin into plain or not, once each", () => {
    const mismatched = operationsWhere(({ row, method }) => {
      const parameters = row.argumentRule?.parameters;
      if (parameters === undefined) {
        return false;
      }
      const listed = [...parameters.plainPaths, ...parameters.otherPaths].map(({ path }) => path);
      const declared = method?.params.kind === "schema" ? leafPaths(method.params.jsonSchema) : [];
      return (
        listed.length !== new Set(listed).size ||
        [...listed].sort().join() !== declared.sort().join()
      );
    });

    expect(mismatched).toEqual([]);
  });

  it("give every parameter path a one-line reason that names the Orca source", () => {
    const paths = CLASSIFIED.flatMap(({ row }) => {
      const parameters = row.argumentRule?.parameters;
      const all = [...(parameters?.plainPaths ?? []), ...(parameters?.otherPaths ?? [])];
      return all.map((parameter) => ({ operation: row.operation, ...parameter }));
    });

    const unexplained = paths.filter(
      ({ reason }) =>
        reason.trim() === "" || reason.includes("\n") || !NAMES_ORCA_SOURCE.test(reason),
    );

    expect(paths.length).toBeGreaterThan(0);
    expect(unexplained.map(({ operation, path }) => `${operation} ${path}`)).toEqual([]);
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
