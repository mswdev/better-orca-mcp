/**
 * TEST SUPPORT ONLY: a real MCP client connected in memory, over the real stdio transport and
 * server assembly, to a server offering the resources (and tools and prompts) given, with a fake or
 * real gate and target registry behind them. Resource and prompt tests read exactly as a client
 * would.
 */
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { type Logger, pino } from "pino";
import { type Env, loadEnv } from "../../config/env.js";
import type { EventJournal } from "../../events/event-journal.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { PolicyGate } from "../../policy/gate.js";
import type { Tier } from "../../policy/tier.js";
import type { PromptRegistration } from "../../prompts/registry.js";
import type { ResourceRegistration } from "../../resources/registry.js";
import { buildServer } from "../../server.js";
import type { ToolRegistration } from "../../tools/registry.js";
import { createServerEvents, type ServerEvents } from "../../transport/server-events.js";
import { startStdioTransport } from "../../transport/stdio.js";
import { UNIT_TEST_VARIABLES } from "./tool-client.js";

/** How the test client names itself. */
const CLIENT_INFO = { name: "resource-test-client", version: "0.0.0" };

/** What the server behind the client is built with. */
export interface ResourceServerSetup {
  readonly resources: readonly ResourceRegistration[];
  /** Tools to offer too, for comparing a resource with a tool; none by default. */
  readonly tools?: readonly ToolRegistration[];
  /** Prompts to offer too; none by default. */
  readonly prompts?: readonly PromptRegistration[];
  readonly gate: PolicyGate;
  readonly targets: TargetRegistry;
  /** The stdio client's tier; `full` by default. */
  readonly tier?: Tier;
  /** Configuration variables, as `loadEnv` reads them. */
  readonly variables?: Readonly<Record<string, string>>;
  /** The server's logger; silent by default. */
  readonly logger?: Logger;
  /** The live-event journal the server reads; none by default. */
  readonly journal?: EventJournal;
  /** The protocol revision the client pins, such as `2026-07-28`; the client's default otherwise. */
  readonly pinnedVersion?: string;
}

/** A connected client and how to close it. */
export interface ResourceClient {
  readonly client: Client;
  readonly env: Env;
  /** The server's change bus and publisher, for tests that announce changes. */
  readonly events: ServerEvents;
  close(): Promise<void>;
}

/**
 * Connects a real client to a server offering the resources given.
 *
 * @param setup - Resources, tools, gate, targets, tier, configuration and logger.
 * @returns The client, the configuration the server used, and a close function.
 */
export async function connectResourceClient(setup: ResourceServerSetup): Promise<ResourceClient> {
  const env = loadEnv({ variables: { ...UNIT_TEST_VARIABLES, ...setup.variables } });
  const logger = setup.logger ?? pino({ level: "silent" });
  const events = createServerEvents(logger);
  const dependencies = {
    env,
    logger,
    changes: events.publisher,
    gate: setup.gate,
    targets: setup.targets,
    ...(setup.journal === undefined ? {} : { journal: setup.journal }),
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = startStdioTransport({
    serverTier: setup.tier ?? "full",
    createServer: (caller) => buildServer(dependencies, caller, registrationsOf(setup)),
    bus: events.bus,
    logger,
    connection: serverSide,
  });
  const client = new Client(CLIENT_INFO, clientOptions(setup.pinnedVersion));
  await client.connect(clientSide);
  const close = async () => {
    await client.close();
    await handle.close();
  };
  return { client, env, events, close };
}

/** The resources, tools and prompts the server offers. */
function registrationsOf(setup: ResourceServerSetup) {
  return { resources: setup.resources, tools: setup.tools ?? [], prompts: setup.prompts ?? [] };
}

/** The key every piece of a target's text sits under in a resource's body. */
const UNTRUSTED_KEY = "untrusted";

/**
 * Whether a JSON value holds a key named `untrusted` at any depth: whether a resource's body
 * carries a target's text.
 *
 * @param value - A parsed body, or any part of one.
 * @returns True when an object at any depth has the key.
 */
export function hasUntrustedKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasUntrustedKey);
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return UNTRUSTED_KEY in value || Object.values(value).some(hasUntrustedKey);
}

/**
 * The description `resources/list` gives a resource.
 *
 * @param client - A connected client.
 * @param uri - The resource's URI.
 * @returns The description, or `undefined` when the resource is not listed or has none.
 */
export async function listedDescription(client: Client, uri: string): Promise<string | undefined> {
  const { resources } = await client.listResources();
  return resources.find((resource) => resource.uri === uri)?.description;
}

/**
 * Reads a resource and parses its one JSON text content.
 *
 * @param client - A connected client.
 * @param uri - The resource's URI.
 * @returns The body and its text, as the client received them.
 * @throws Error when the result is not one text content for that URI.
 */
export async function readJsonResource(
  client: Client,
  uri: string,
): Promise<{ body: Record<string, unknown>; text: string }> {
  const result = await client.readResource({ uri });
  const [content, ...rest] = result.contents;
  if (content === undefined || rest.length > 0 || !("text" in content) || content.uri !== uri) {
    throw new Error(`expected one text content for ${uri}`);
  }
  return { body: JSON.parse(content.text), text: content.text };
}

/** The client's options: a pinned protocol revision when one is given, the defaults otherwise. */
function clientOptions(pinnedVersion: string | undefined): ClientOptions | undefined {
  return pinnedVersion === undefined
    ? undefined
    : { versionNegotiation: { mode: { pin: pinnedVersion } } };
}
