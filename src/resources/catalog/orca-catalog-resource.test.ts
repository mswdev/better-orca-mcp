import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { findCommands } from "../../catalog/search/command-search.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  readJsonResource,
} from "../../test-support/gate/resource-client.js";
import { ORCA_CATALOG_RESOURCE, ORCA_CATALOG_RESOURCE_URI } from "./orca-catalog-resource.js";

/** Reads the resource with the output limit given, through a gate it must never call. */
async function readCatalog(variables: Record<string, string> = {}) {
  const gate = new FakePolicyGate(() => {
    throw new Error("the catalog resource must not reach the gate");
  });
  const connected = await connectResourceClient({
    resources: [ORCA_CATALOG_RESOURCE],
    gate,
    targets: new FakeTargetRegistry([]),
    variables,
  });
  try {
    return (await readJsonResource(connected.client, ORCA_CATALOG_RESOURCE_URI)).body;
  } finally {
    await connected.close();
  }
}

describe("orca://catalog/cli", () => {
  it("lists every ordinary command, as orca_search finds them, with the Orca release", async () => {
    const body = await readCatalog({ ORCA_MCP_OUTPUT_LIMIT_BYTES: String(4 * 1024 * 1024) });

    expect(body.orcaRelease).toBe(getCliCatalog().document.orca.version);
    expect(body.commands).toHaveLength(findCommands(undefined).length);
    expect(body.commands).toContainEqual({
      operation: "cli:worktree list",
      summary: expect.any(String),
      operationClass: "read",
    });
    expect(body.omittedCount).toBeUndefined();
  });

  it("counts the commands it leaves out to stay within the output limit", async () => {
    const body = await readCatalog({ ORCA_MCP_OUTPUT_LIMIT_BYTES: "16384" });

    expect(body.omittedCount).toBeGreaterThan(0);
    expect((body.commands as unknown[]).length + Number(body.omittedCount)).toBe(
      findCommands(undefined).length,
    );
  });
});
