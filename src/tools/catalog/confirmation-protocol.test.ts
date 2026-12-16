/**
 * Which protocol forms can confirm a destructive call: each era over each real transport, with a
 * client that declares form elicitation, one that declares only URL elicitation, and one that
 * declares none. Only a client that can show a form is ever asked; every other gets
 * `confirmation_unavailable`, never the SDK's protocol error.
 */

import {
  Client,
  type ClientOptions,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { BearerAuthenticator } from "../../auth/bearer.js";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { loadEnv } from "../../config/env.js";
import { createLocalTarget } from "../../fleet/target.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import { buildServer, type CallerServerFactory, type ProtocolEra } from "../../server.js";
import { FakeBackend, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import { errorOf, type ReceivedToolResult } from "../../test-support/gate/tool-client.js";
import { startHttpTransport } from "../../transport/http/http-transport.js";
import { HttpRouteTable } from "../../transport/http/route-registry.js";
import { createServerEvents } from "../../transport/server-events.js";
import { startStdioTransport } from "../../transport/stdio.js";
import { ORCA_RUN_WRITE_TOOL } from "./orca-run-write.js";

/** Obviously fake, and as long as the configuration requires. */
const FAKE_TOKEN = "fake-bearer-token-for-tests-0123456789";
const LOOPBACK = "127.0.0.1";
const DESTRUCTIVE_CALL = { target: "local", operation: "cli:terminal close" };

/** What the client declares: a form, only a URL, or no elicitation. */
type Declared = "form" | "url-only" | "none";

const CAPABILITIES: Record<Declared, ClientOptions["capabilities"]> = {
  form: { elicitation: { form: {} } },
  "url-only": { elicitation: { url: {} } },
  none: {},
};

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A server factory at `full-confirm` over a fake backend. */
function compose() {
  const logger = pino({ level: "silent" });
  const events = createServerEvents(logger);
  const backend = new FakeBackend(() => ({ closed: true }));
  const dependencies = {
    env: loadEnv({ variables: {} }),
    logger,
    changes: events.publisher,
    gate: new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config: createPolicyConfig({
        ORCA_MCP_TIER: "full-confirm",
        ORCA_MCP_TARGETS: undefined,
        ORCA_MCP_DENY: undefined,
      }),
      router: backend,
      audit: { record: async () => undefined },
    }),
    targets: new FakeTargetRegistry([createLocalTarget()]),
  };
  const createServer: CallerServerFactory = (caller) =>
    buildServer(dependencies, caller, { tools: [ORCA_RUN_WRITE_TOOL] });
  return { events, createServer, logger, backend };
}

/** A client of an era that declares what it is given and approves every form. */
function clientOf(era: ProtocolEra, declared: Declared): { client: Client; prompts: string[] } {
  const prompts: string[] = [];
  const pinned =
    era === "modern" ? { versionNegotiation: { mode: { pin: "2026-07-28" as const } } } : {};
  const client = new Client(
    { name: "confirmation-protocol-client", version: "0.0.0" },
    { ...pinned, capabilities: CAPABILITIES[declared] },
  );
  if (declared !== "none") {
    client.setRequestHandler("elicitation/create", async (request) => {
      prompts.push(request.params.message);
      return { action: "accept", content: { confirm: true } };
    });
  }
  return { client, prompts };
}

/** Calls the destructive operation over stdio. */
async function overStdio(era: ProtocolEra, declared: Declared) {
  const composition = compose();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = startStdioTransport({
    serverTier: "full-confirm",
    createServer: composition.createServer,
    bus: composition.events.bus,
    logger: composition.logger,
    connection: serverSide,
  });
  const { client, prompts } = clientOf(era, declared);
  await client.connect(clientSide);
  cleanups.push(async () => {
    await client.close();
    await handle.close();
  });
  const result = await client.callTool({ name: "orca_run_write", arguments: DESTRUCTIVE_CALL });
  return { result: result as ReceivedToolResult, prompts, backend: composition.backend };
}

/** Calls the destructive operation over Streamable HTTP on loopback. */
async function overHttp(era: ProtocolEra, declared: Declared) {
  const composition = compose();
  const handle = await startHttpTransport({
    host: LOOPBACK,
    port: 0,
    allowedHosts: [LOOPBACK],
    authenticators: [new BearerAuthenticator(FAKE_TOKEN, "full-confirm")],
    routes: new HttpRouteTable(),
    bus: composition.events.bus,
    serverTier: "full-confirm",
    createServer: composition.createServer,
    logger: composition.logger,
  });
  cleanups.push(() => handle.close());
  const url = new URL(`http://${LOOPBACK}:${handle.port}/mcp`);
  const headers = { authorization: `Bearer ${FAKE_TOKEN}` };
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } });
  const { client, prompts } = clientOf(era, declared);
  await client.connect(transport);
  cleanups.push(() => client.close());
  const result = await client.callTool({ name: "orca_run_write", arguments: DESTRUCTIVE_CALL });
  return { result: result as ReceivedToolResult, prompts, backend: composition.backend };
}

/** Every form, and whether it confirms. */
const FORMS: readonly [string, ProtocolEra, Declared, typeof overStdio, boolean][] = [
  ["stdio, 2026-07-28, form", "modern", "form", overStdio, true],
  ["stdio, 2025 (legacy shim), form", "legacy", "form", overStdio, true],
  ["HTTP, 2026-07-28, form", "modern", "form", overHttp, true],
  ["HTTP, 2025 stateless", "legacy", "form", overHttp, false],
  ["stdio, 2026-07-28, URL only", "modern", "url-only", overStdio, false],
  ["stdio, 2025, URL only", "legacy", "url-only", overStdio, false],
  ["stdio, 2026-07-28, no elicitation", "modern", "none", overStdio, false],
  ["stdio, 2025, no elicitation", "legacy", "none", overStdio, false],
  ["HTTP, 2026-07-28, no elicitation", "modern", "none", overHttp, false],
];

describe("confirmation across protocol forms", () => {
  it.each(FORMS)("%s", async (_label, era, declared, call, confirms) => {
    const { result, prompts, backend } = await call(era, declared);

    if (confirms) {
      expect(result.structuredContent).toMatchObject({ confirmedByHuman: true });
      expect(prompts).toHaveLength(1);
      expect(backend.requests).toHaveLength(1);
    } else {
      expect(errorOf(result)).toMatchObject({ reason: "confirmation_unavailable" });
      expect(prompts).toEqual([]);
      expect(backend.requests).toEqual([]);
    }
  });
});
