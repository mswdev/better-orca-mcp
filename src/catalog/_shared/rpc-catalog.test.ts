import { describe, expect, it } from "vitest";
import type { RpcCatalogDocument, RpcMethodEntry } from "../catalog-entry.js";
import { isValidOperationAddress } from "../operation.js";
import { createRpcCatalog, findRpcMethod, getRpcCatalog } from "./rpc-catalog.js";

/** A method entry with every field set, for small hand-written documents. */
function method(name: string): RpcMethodEntry {
  return {
    surface: "rpc",
    name,
    streaming: false,
    permission: "workspace",
    share: "not-shared",
    orchestrationAccess: null,
    layoutWrite: false,
    params: { kind: "none" },
  };
}

/** A document holding the given methods. */
function documentWith(methods: readonly RpcMethodEntry[]): RpcCatalogDocument {
  return {
    schemaVersion: 1,
    orca: { version: "9.9.9", tag: "v9.9.9", commit: "0".repeat(40) },
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    counts: {
      methods: methods.length,
      streaming: 0,
      layoutWrite: 0,
      byPermission: {},
      byShare: {},
      byOrchestrationAccess: {},
      byParams: { none: methods.length, schema: 0, schemaWithFallbacks: 0, unconverted: 0 },
    },
    rpc: { methods: [...methods] },
  };
}

describe("createRpcCatalog", () => {
  it("finds methods by name and lists their names sorted", () => {
    const catalog = createRpcCatalog(documentWith([method("status.get"), method("git.diff")]));

    expect(catalog.names).toEqual(["git.diff", "status.get"]);
    expect(catalog.findMethod("git.diff")?.name).toBe("git.diff");
    expect(catalog.findMethod("git.missing")).toBeUndefined();
  });

  it("refuses a document with two methods of one name", () => {
    expect(() => createRpcCatalog(documentWith([method("git.diff"), method("git.diff")]))).toThrow(
      /Two catalog methods are named git.diff/,
    );
  });

  it("refuses a document that breaks the schema", () => {
    expect(() => createRpcCatalog({ schemaVersion: 2 })).toThrow();
  });
});

describe("the checked-in runtime-method catalog", () => {
  const catalog = getRpcCatalog();

  it("is built once", () => {
    expect(getRpcCatalog()).toBe(catalog);
  });

  it("holds every method at the pin, each a valid rpc address", () => {
    const counts = catalog.document.counts;

    expect(catalog.methods.length).toBe(counts.methods);
    expect(catalog.methods.filter((entry) => entry.streaming).length).toBe(counts.streaming);
    expect(
      catalog.names.filter((name) => !isValidOperationAddress({ surface: "rpc", name })),
    ).toEqual([]);
  });

  it("matches the counts it records", () => {
    const { byParams } = catalog.document.counts;
    const total = byParams.none + byParams.schema + byParams.schemaWithFallbacks;

    expect(total + byParams.unconverted).toBe(catalog.methods.length);
  });

  it("finds a method only for an rpc address", () => {
    expect(findRpcMethod({ surface: "rpc", name: "git.diff" })?.name).toBe("git.diff");
    expect(findRpcMethod({ surface: "cli", name: "git.diff" })).toBeUndefined();
  });
});
