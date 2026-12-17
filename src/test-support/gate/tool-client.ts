/**
 * TEST SUPPORT ONLY: a real MCP client connected in memory, over the real stdio transport and
 * server assembly, to a server offering the tools given. Tool tests call tools exactly as a
 * client would, in either protocol era, with a fake gate and target registry behind them.
 */
import { Client, type ClientOptions, type ElicitResult } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { type Logger, pino } from "pino";
import { type Env, loadEnv } from "../../config/env.js";
import type { EventJournal } from "../../events/event-journal.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { AuthContext } from "../../policy/auth-context.js";
import type { PolicyGate } from "../../policy/gate.js";
import type { Tier, TransportMode } from "../../policy/tier.js";
import { buildServer, type ProtocolEra, type ServerCaller } from "../../server.js";
import type { ToolRegistration } from "../../tools/registry.js";
import { createServerEvents } from "../../transport/server-events.js";
import { startStdioTransport } from "../../transport/stdio.js";

/**
 * Variables every test server starts with unless its test sets them: an Orca CLI path where
 * nothing exists, so a process-wide reader that a tool or resource uses by default (the CLI's
 * version, its own command list) fails to start a process instead of running the host's Orca CLI.
 */
export const UNIT_TEST_VARIABLES: Readonly<Record<string, string>> = {
  ORCA_CLI_PATH: "/path/to/no-orca-cli-in-unit-tests",
};

/** What the server behind the client is built with. */
export interface ToolServerSetup {
  readonly tools: readonly ToolRegistration[];
  readonly gate: PolicyGate;
  readonly targets: TargetRegistry;
  /** The stdio client's tier; `full` by default. */
  readonly tier?: Tier;
  /** Configuration variables, as `loadEnv` reads them. */
  readonly variables?: Readonly<Record<string, string>>;
  /** The server's logger; silent by default. */
  readonly logger?: Logger;
  /** The protocol era of the client; `modern` by default. */
  readonly era?: ProtocolEra;
  /**
   * The transport mode the server's caller has; `stdio` by default. `http` keeps the in-memory
   * connection but gives the server a bearer caller over HTTP, as the HTTP transport would, so
   * the policy gate decides as it does for an HTTP client.
   */
  readonly mode?: TransportMode;
  /**
   * When set, the client declares form elicitation and answers every prompt with this; the
   * prompts it was asked are kept in `ToolClient.prompts`. Without it the client cannot prompt.
   */
  readonly elicitation?: ElicitationAnswer;
  /** The live-event journal the server reads; none by default. */
  readonly journal?: EventJournal;
  /**
   * When set, the server's caller is this client, whatever the mode: a test of two clients gives
   * each its own identity (an OAuth grant, the bearer principal).
   */
  readonly auth?: AuthContext;
}

/** How a test client answers a prompt: from its message. */
export type ElicitationAnswer = (message: string) => ElicitResult;

/** The caller as the transport made it, or as the HTTP transport would for a bearer client. */
function callerInMode(caller: ServerCaller, mode: TransportMode | undefined): ServerCaller {
  if (mode !== "http") {
    return caller;
  }
  return {
    ...caller,
    mode: "http",
    auth: { scheme: "bearer", clientId: "bearer", tier: caller.auth.tier },
  };
}

/** The caller for a setup: its mode's, with the setup's own client when it names one. */
function callerFor(caller: ServerCaller, setup: ToolServerSetup): ServerCaller {
  const inMode = callerInMode(caller, setup.mode);
  return setup.auth === undefined ? inMode : { ...inMode, auth: setup.auth };
}

/** A connected client and how to close it. */
export interface ToolClient {
  readonly client: Client;
  readonly env: Env;
  /** The message of every prompt the server sent, in order. */
  readonly prompts: readonly string[];
  close(): Promise<void>;
}

/** How each era's client is configured. */
const CLIENT_OPTIONS: Record<ProtocolEra, ClientOptions | undefined> = {
  modern: { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  legacy: undefined,
};

/**
 * Connects a real client to a server offering the tools given.
 *
 * @param setup - Tools, gate, targets, tier, configuration, logger and era.
 * @returns The client, the configuration the server used, and a close function.
 */
export async function connectToolClient(setup: ToolServerSetup): Promise<ToolClient> {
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
    createServer: (caller) =>
      buildServer(dependencies, callerFor(caller, setup), { tools: setup.tools }),
    bus: events.bus,
    logger,
    connection: serverSide,
  });
  const { client, prompts } = createClient(setup);
  await client.connect(clientSide);
  const close = async () => {
    await client.close();
    await handle.close();
  };
  return { client, env, prompts, close };
}

/** A client of the setup's era that answers prompts when the setup says how. */
function createClient(setup: ToolServerSetup): { client: Client; prompts: string[] } {
  const prompts: string[] = [];
  const options = CLIENT_OPTIONS[setup.era ?? "modern"];
  const answer = setup.elicitation;
  if (answer === undefined) {
    return { client: new Client({ name: "tool-test-client", version: "0.0.0" }, options), prompts };
  }
  const capabilities = { elicitation: { form: {} } };
  const client = new Client(
    { name: "tool-test-client", version: "0.0.0" },
    { ...options, capabilities },
  );
  client.setRequestHandler("elicitation/create", async (request) => {
    prompts.push(request.params.message);
    return answer(request.params.message);
  });
  return { client, prompts };
}

/** A tool result's error, parsed from its JSON text. */
export function errorOf(result: { content?: unknown; isError?: boolean }): Record<string, unknown> {
  const [block] = result.content as { type: string; text: string }[];
  return JSON.parse(block?.text ?? "{}").error;
}

/** A tool result as the client receives it. */
export interface ReceivedToolResult {
  readonly isError?: boolean;
  readonly structuredContent?: Record<string, unknown>;
  readonly content?: unknown;
}

/**
 * Connects, calls one tool once and disconnects.
 *
 * @param setup - The server behind the client.
 * @param name - The tool.
 * @param args - Its arguments.
 * @returns The result.
 */
export async function callToolOnce(
  setup: ToolServerSetup,
  name: string,
  args: Record<string, unknown>,
): Promise<ReceivedToolResult> {
  const connected = await connectToolClient(setup);
  try {
    return (await connected.client.callTool({ name, arguments: args })) as ReceivedToolResult;
  } finally {
    await connected.close();
  }
}
