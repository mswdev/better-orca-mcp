import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { PENDING_RPC_METHODS } from "../../catalog/_shared/rpc-pending.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  readJsonResource,
} from "../../test-support/gate/resource-client.js";
import {
  methodGroup,
  ORCA_RPC_CATALOG_RESOURCE,
  ORCA_RPC_CATALOG_RESOURCE_URI,
} from "./orca-rpc-catalog-resource.js";

/** The server's default output limit (`ORCA_MCP_OUTPUT_LIMIT_BYTES`). */
const DEFAULT_OUTPUT_LIMIT_BYTES = 65_536;
/** A limit that holds only part of it. */
const PART_LISTING_BYTES = 16 * 1024;

/** Reads the resource with the output limit given, through a gate it must never call. */
async function readMethods(limitBytes: number) {
  const gate = new FakePolicyGate(() => {
    throw new Error("the catalog resource must not reach the gate");
  });
  const connected = await connectResourceClient({
    resources: [ORCA_RPC_CATALOG_RESOURCE],
    gate,
    targets: new FakeTargetRegistry([]),
    variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limitBytes) },
  });
  try {
    return (await readJsonResource(connected.client, ORCA_RPC_CATALOG_RESOURCE_URI)).body;
  } finally {
    await connected.close();
  }
}

/** Every name a listing holds, across its groups. */
function namesIn(body: Record<string, unknown>): string[] {
  return Object.values(body.methodsByClass as Record<string, string[]>).flat();
}

describe("orca://catalog/rpc", () => {
  it("lists every runtime method by name and class at the default output limit", async () => {
    const body = await readMethods(DEFAULT_OUTPUT_LIMIT_BYTES);
    const groups = body.methodsByClass as Record<string, string[]>;

    expect(body.orcaRelease).toBe(getCliCatalog().document.orca.version);
    expect(namesIn(body).sort()).toEqual(
      getRpcCatalog()
        .methods.map((method) => method.name)
        .sort(),
    );
    expect(groups.read).toContain("git.diff");
    expect(groups.unclassified ?? []).toHaveLength(PENDING_RPC_METHODS.length);
    expect(Object.keys(groups)).toEqual(
      ["read", "message", "write", "exec", "destructive", "admin", "self", "unclassified"].filter(
        (group) => groups[group] !== undefined,
      ),
    );
    expect(body.seeAlso).toMatch(/orca_search .*orca_describe/);
    expect(body.omittedCount).toBeUndefined();
  });

  it("counts the methods it leaves out to stay within a smaller output limit", async () => {
    const body = await readMethods(PART_LISTING_BYTES);

    expect(body.omittedCount).toBeGreaterThan(0);
    expect(namesIn(body).length + Number(body.omittedCount)).toBe(getRpcCatalog().methods.length);
  });
});

describe("methodGroup", () => {
  it("lists a method under its class, or as unclassified when it has none", () => {
    expect(methodGroup("read")).toBe("read");
    expect(methodGroup(null)).toBe("unclassified");
  });
});
