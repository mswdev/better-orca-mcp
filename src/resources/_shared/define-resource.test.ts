import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  type ResourceClient,
  readJsonResource,
} from "../../test-support/gate/resource-client.js";
import {
  defineResource,
  RESOURCE_FAILURE_LOG_MESSAGE,
  RESOURCE_INTERNAL_ERROR_MESSAGE,
  type ResourceDefinition,
} from "./define-resource.js";

const URI = "orca://example";
const opened: ResourceClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** A client of a server offering one resource, logging errors into `lines`. */
async function connectTo(read: ResourceDefinition["read"], lines: string[] = []) {
  const resource = defineResource({
    name: "example",
    uri: URI,
    title: "Example",
    description: "An example.",
    read,
  });
  const logger = pino({ level: "error" }, { write: (line: string) => void lines.push(line) });
  const connection = await connectResourceClient({
    resources: [resource],
    gate: new FakePolicyGate(() => {
      throw new Error("not called");
    }),
    targets: new FakeTargetRegistry([]),
    logger,
  });
  opened.push(connection);
  return connection.client;
}

describe("defineResource", () => {
  it("registers nothing that runs until a client reads, then serves the body as JSON", async () => {
    let reads = 0;
    const client = await connectTo(async () => {
      reads += 1;
      return { ok: true };
    });

    const { resources } = await client.listResources();
    const readsBefore = reads;
    const { body } = await readJsonResource(client, URI);

    expect(resources).toEqual([
      expect.objectContaining({
        uri: URI,
        name: "example",
        title: "Example",
        mimeType: "application/json",
      }),
    ]);
    expect(readsBefore).toBe(0);
    expect(body).toEqual({ ok: true });
  });

  it("gives the read a caller that names the resource by name, never by its orca:// URI", async () => {
    let seen: GatedCaller | undefined;
    const client = await connectTo(async ({ caller }) => {
      seen = caller;
      return {};
    });

    await readJsonResource(client, URI);

    expect(seen).toMatchObject({ tool: "example", origin: "resource", mode: "stdio" });
    expect(seen?.auth.tier).toBe("full");
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });

  it("turns an unexpected failure into an internal error body, the details only in the log", async () => {
    const lines: string[] = [];
    const client = await connectTo(async () => {
      throw new Error("fake-secret detail");
    }, lines);

    const { body, text } = await readJsonResource(client, URI);

    const error = body.error as { code: string; message: string; correlationId: string };
    expect(error).toMatchObject({ code: "internal", message: RESOURCE_INTERNAL_ERROR_MESSAGE });
    expect(text).not.toContain("fake-secret");
    expect(lines.join("")).toContain(error.correlationId);
    expect(lines.join("")).toContain(RESOURCE_FAILURE_LOG_MESSAGE);
  });
});
