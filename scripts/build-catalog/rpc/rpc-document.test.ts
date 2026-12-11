import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  RpcCatalogDocumentSchema,
  type RpcMethodEntry,
} from "../../../src/catalog/catalog-entry.js";
import { serializeCatalogDocument } from "../catalog-document.js";
import { buildMethodEntries } from "./method-entries.js";
import { buildRpcCatalogDocument, JSON_SCHEMA_DIALECT } from "./rpc-document.js";
import { loadRpcRegistry } from "./rpc-registry.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_ORCA = join(HERE, "..", "fixtures", "synthetic-orca");
const NODE_MODULES = resolve(HERE, "..", "..", "..", "node_modules");
const RELEASE = { version: "9.9.9", tag: "v9.9.9", commit: "0".repeat(40) };

let methods: RpcMethodEntry[];

beforeAll(async () => {
  methods = buildMethodEntries(await loadRpcRegistry(SYNTHETIC_ORCA, NODE_MODULES));
});

/** One method's entry. */
function methodNamed(name: string): RpcMethodEntry | undefined {
  return methods.find((method) => method.name === name);
}

describe("buildRpcCatalogDocument over the synthetic registry", () => {
  it("counts methods by stream, marker and kind of parameters", () => {
    const document = buildRpcCatalogDocument(RELEASE, methods);

    expect(document.orca).toEqual(RELEASE);
    expect(document.jsonSchemaDialect).toBe(JSON_SCHEMA_DIALECT);
    expect(document.counts).toEqual({
      methods: 7,
      streaming: 1,
      layoutWrite: 1,
      byPermission: { "host-admin": 1, "settings-write": 1, workspace: 5 },
      byShare: { chat: 1, "not-shared": 5, scoped: 1 },
      byOrchestrationAccess: { none: 6, writes: 1 },
      byParams: { none: 1, schema: 4, schemaWithFallbacks: 1, unconverted: 1 },
    });
  });

  it("sorts methods by name", () => {
    const document = buildRpcCatalogDocument(RELEASE, methods);

    expect(document.rpc.methods.map((method) => method.name)).toEqual([
      "browser.click",
      "git.status",
      "layout.set",
      "orchestration.send",
      "status.get",
      "terminal.subscribe",
      "tree.import",
    ]);
  });

  it("writes Orca's coercing and lazy parameters as the types they validate", () => {
    expect(methodNamed("git.status")?.params).toEqual({
      kind: "schema",
      jsonSchema: {
        type: "object",
        properties: {
          worktree: { type: "string", minLength: 1 },
          paths: { type: "array", items: { type: "string", minLength: 1 } },
          note: { type: "string" },
          mode: {
            anyOf: [
              { type: "string", const: "full" },
              { type: "string", minLength: 1 },
            ],
          },
        },
        required: ["worktree"],
      },
      fallbacks: [],
    });
  });

  it("records a custom predicate as a fallback and unwraps an optional coercion", () => {
    expect(methodNamed("browser.click")?.params).toEqual({
      kind: "schema",
      jsonSchema: {
        type: "object",
        properties: { expectUrl: {}, checked: { type: "boolean" } },
      },
      fallbacks: [{ pointer: "/properties/expectUrl", zodType: "custom" }],
    });
  });

  it("lists a method whose schema cannot be converted", () => {
    expect(methodNamed("tree.import")?.params.kind).toBe("unconverted");
  });

  it("serializes to the same text twice, matching its schema", () => {
    const first = serializeCatalogDocument(buildRpcCatalogDocument(RELEASE, methods));
    const second = serializeCatalogDocument(buildRpcCatalogDocument(RELEASE, methods));

    expect(second).toBe(first);
    expect(RpcCatalogDocumentSchema.parse(JSON.parse(first))).toBeTruthy();
    expect(first.endsWith("}\n")).toBe(true);
  });
});
