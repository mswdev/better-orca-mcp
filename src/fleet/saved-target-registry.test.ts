import { describe, expect, it } from "vitest";
import { SavedTargetRegistry } from "./saved-target-registry.js";
import { parseTargetName } from "./target.js";
import type { SavedEnvironment } from "./target-naming.js";

const ENVIRONMENTS: readonly SavedEnvironment[] = [
  { id: "id-1", name: "harness" },
  { id: "id-2", name: "Local" },
];

/** A registry over a fixed list of saved environments. */
function registry(includeLocal: boolean, environments = ENVIRONMENTS): SavedTargetRegistry {
  return new SavedTargetRegistry({ includeLocal, listEnvironments: async () => environments });
}

describe("SavedTargetRegistry", () => {
  it("lists local first in stdio mode, then one target per usable environment", async () => {
    const targets = await registry(true).list();

    expect(targets).toEqual([
      { kind: "local", name: "local" },
      { kind: "paired", name: "harness", environmentName: "harness" },
    ]);
  });

  it("has no local target over HTTP", async () => {
    const targets = await registry(false).list();

    expect(targets.map((target) => target.name)).toEqual(["harness"]);
  });

  it("reports the environments it left out", async () => {
    const inventory = await registry(true).inventory();

    expect(inventory.skipped).toEqual([
      { environment: { id: "id-2", name: "Local" }, reason: "reserved_name" },
    ]);
  });

  it("finds a target by name, or nothing", async () => {
    const known = await registry(true).get(parseTargetName("harness"));
    const unknown = await registry(true).get(parseTargetName("missing"));

    expect(known).toEqual({ kind: "paired", name: "harness", environmentName: "harness" });
    expect(unknown).toBeUndefined();
  });

  it("reads Orca's store on every call", async () => {
    let calls = 0;
    const counting = new SavedTargetRegistry({
      includeLocal: false,
      listEnvironments: async () => {
        calls += 1;
        return [];
      },
    });

    await counting.list();
    await counting.list();

    expect(calls).toBe(2);
  });

  it("passes on a listing failure", async () => {
    const failing = new SavedTargetRegistry({
      includeLocal: true,
      listEnvironments: async () => {
        throw new Error("listing failed");
      },
    });

    await expect(failing.list()).rejects.toThrow("listing failed");
  });
});
