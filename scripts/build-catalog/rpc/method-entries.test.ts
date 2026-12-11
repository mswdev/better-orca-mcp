import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildMethodEntries } from "./method-entries.js";
import type { JsonSchemaConverter, OrcaRpcMethod, OrcaRpcRegistry } from "./rpc-registry.js";

/** A registry of hand-written methods, converted with this repository's zod. */
function registryOf(methods: readonly Partial<OrcaRpcMethod>[]): OrcaRpcRegistry {
  return {
    methods: methods.map((method) => ({
      name: "status.get",
      permission: "workspace",
      share: "not-shared",
      params: null,
      ...method,
    })),
    toJsonSchema: z.toJSONSchema as unknown as JsonSchemaConverter,
    stubbedPackages: [],
  };
}

describe("buildMethodEntries", () => {
  it("records each method's name, streaming, markers and parameters, sorted by name", () => {
    const registry = registryOf([
      { name: "terminal.subscribe", stream: true, share: { kind: "chat" } },
      { name: "layout.set", permission: "settings-write", answersLayoutWrite: true },
    ]);

    expect(buildMethodEntries(registry)).toEqual([
      {
        surface: "rpc",
        name: "layout.set",
        streaming: false,
        permission: "settings-write",
        share: "not-shared",
        orchestrationAccess: null,
        layoutWrite: true,
        params: { kind: "none" },
      },
      {
        surface: "rpc",
        name: "terminal.subscribe",
        streaming: true,
        permission: "workspace",
        share: "chat",
        orchestrationAccess: null,
        layoutWrite: false,
        params: { kind: "none" },
      },
    ]);
  });

  it("keeps an access declaration's fields, with its targets sorted and its rule as a flag", () => {
    const registry = registryOf([
      {
        name: "orchestration.send",
        orchestrationAccess: {
          kind: "writes",
          caller: "from",
          callerPane: "senderPaneKey",
          server: "on",
          targets: { to: "party", dispatchId: "dispatch" },
          collection: true,
          rule: () => undefined,
        },
      },
    ]);

    const [entry] = buildMethodEntries(registry);

    expect(JSON.stringify(entry?.orchestrationAccess)).toBe(
      JSON.stringify({
        kind: "writes",
        caller: "from",
        callerPane: "senderPaneKey",
        server: "on",
        targets: { dispatchId: "dispatch", to: "party" },
        collection: true,
        rule: true,
      }),
    );
  });

  it("leaves out the access fields a method does not declare", () => {
    const registry = registryOf([
      { name: "orchestration.inbox", orchestrationAccess: { kind: "reads", targets: {} } },
    ]);

    const [entry] = buildMethodEntries(registry);

    expect(entry?.orchestrationAccess).toEqual({
      kind: "reads",
      targets: {},
      collection: false,
      rule: false,
    });
  });

  it("converts the parameters", () => {
    const registry = registryOf([
      { name: "git.status", params: z.object({ worktree: z.string() }) },
    ]);

    const [entry] = buildMethodEntries(registry);

    expect(entry?.params).toMatchObject({ kind: "schema", fallbacks: [] });
  });

  it("refuses a registry that lists a name twice", () => {
    const registry = registryOf([{ name: "status.get" }, { name: "status.get" }]);

    expect(() => buildMethodEntries(registry)).toThrow(/lists a method name twice/);
  });

  it("refuses a permission or share the catalog does not know", () => {
    expect(() => buildMethodEntries(registryOf([{ permission: "root" }]))).toThrow(
      /status.get declares an unknown permission/,
    );
    expect(() => buildMethodEntries(registryOf([{ share: { kind: "team" } }]))).toThrow(
      /status.get declares an unknown share/,
    );
  });

  it("refuses an access kind the catalog does not know", () => {
    const registry = registryOf([{ orchestrationAccess: { kind: "relay", targets: {} } }]);

    expect(() => buildMethodEntries(registry)).toThrow();
  });
});
