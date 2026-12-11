import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadRpcRegistry, REGISTRY_MODULE } from "./rpc-registry.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_ORCA = join(HERE, "..", "fixtures", "synthetic-orca");
const NODE_MODULES = resolve(HERE, "..", "..", "..", "node_modules");
const LAYOUT_OWNER = "ORCA_LAYOUT_OWNER_RESOLVED";

/** Writes a checkout whose registry module holds the given text, and returns its path. */
function writeCheckout(registryText: string): string {
  const checkout = mkdtempSync(join(tmpdir(), "synthetic-rpc-"));
  mkdirSync(dirname(join(checkout, REGISTRY_MODULE)), { recursive: true });
  writeFileSync(join(checkout, REGISTRY_MODULE), registryText);
  return checkout;
}

/** Loads a registry from a throwaway checkout, removing it afterwards. */
async function loadFrom(registryText: string) {
  const checkout = writeCheckout(registryText);
  try {
    return await loadRpcRegistry(checkout, NODE_MODULES);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

describe("loadRpcRegistry", () => {
  afterEach(() => {
    delete process.env[LAYOUT_OWNER];
  });

  it("loads every method a layout-owner build registers, with Orca's defines and setting", async () => {
    const registry = await loadRpcRegistry(SYNTHETIC_ORCA, NODE_MODULES);

    expect(registry.methods.map((method) => method.name)).toEqual([
      "status.get",
      "git.status",
      "terminal.subscribe",
      "orchestration.send",
      "browser.click",
      "tree.import",
      "layout.set",
    ]);
  });

  it("stubs every package but zod, and names the stubbed ones", async () => {
    const registry = await loadRpcRegistry(SYNTHETIC_ORCA, NODE_MODULES);

    expect(registry.stubbedPackages).toEqual(["tweetnacl"]);
  });

  it("gives back the zod converter the registry's schemas were built with", async () => {
    const registry = await loadRpcRegistry(SYNTHETIC_ORCA, NODE_MODULES);
    const layout = registry.methods.find((method) => method.name === "layout.set");

    const converted = layout?.params && registry.toJsonSchema(layout.params, { io: "input" });

    expect(converted).toMatchObject({ properties: { layout: { type: "string" } } });
  });

  it("puts the layout-owner setting back as it was", async () => {
    process.env[LAYOUT_OWNER] = "renderer";

    await loadRpcRegistry(SYNTHETIC_ORCA, NODE_MODULES);

    expect(process.env[LAYOUT_OWNER]).toBe("renderer");
  });

  it("leaves the layout-owner setting unset when it was unset", async () => {
    await loadRpcRegistry(SYNTHETIC_ORCA, NODE_MODULES);

    expect(process.env[LAYOUT_OWNER]).toBeUndefined();
  });

  it("fails when the registry uses a package while it loads", async () => {
    const text =
      'import nacl from "tweetnacl";\nexport const ALL_RPC_METHODS = [nacl.randomBytes(1)];\n';

    await expect(loadFrom(text)).rejects.toThrow(/package Orca's registry imports was used/);
  });

  it("fails when the registry exports no method list", async () => {
    await expect(loadFrom("export const ALL_RPC_METHODS = {};\n")).rejects.toThrow(
      /ALL_RPC_METHODS is not an array/,
    );
  });

  it("fails instead of guessing when a module cannot be resolved", async () => {
    const text = 'export { ALL_RPC_METHODS } from "./missing-module";\n';

    await expect(loadFrom(text)).rejects.toThrow(/Build failed/);
  });
});
