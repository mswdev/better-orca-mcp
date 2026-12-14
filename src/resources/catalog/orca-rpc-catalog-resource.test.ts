import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  readJsonResource,
} from "../../test-support/gate/resource-client.js";
import {
  ORCA_RPC_CATALOG_RESOURCE,
  ORCA_RPC_CATALOG_RESOURCE_URI,
} from "./orca-rpc-catalog-resource.js";

/** A limit large enough for the whole listing. */
const WHOLE_LISTING_BYTES = 4 * 1024 * 1024;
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

describe("orca://catalog/rpc", () => {
  it("lists every runtime method with its class, and the Orca release", async () => {
    const body = await readMethods(WHOLE_LISTING_BYTES);

    expect(body.orcaRelease).toBe(getCliCatalog().document.orca.version);
    expect(body.methods).toHaveLength(getRpcCatalog().methods.length);
    expect(body.methods).toContainEqual({
      operation: "rpc:git.diff",
      summary: expect.any(String),
      operationClass: "read",
    });
    expect(body.omittedCount).toBeUndefined();
  });

  it("counts the methods it leaves out to stay within the output limit", async () => {
    const body = await readMethods(PART_LISTING_BYTES);

    expect(body.omittedCount).toBeGreaterThan(0);
    expect((body.methods as unknown[]).length + Number(body.omittedCount)).toBe(
      getRpcCatalog().methods.length,
    );
  });
});
