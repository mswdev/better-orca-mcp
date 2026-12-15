/**
 * TEST SUPPORT ONLY: the real server on either transport for the container integration tests of
 * the acting tools, a call that returns the structured result or the error, and the operations
 * the server's audit log recorded. Runs only inside the harness runner container.
 */
import type { Client } from "@modelcontextprotocol/client";
import type { Tier } from "../../policy/tier.js";
import {
  auditText,
  connectHttpClient,
  connectStdioServer,
  freshDataDirectory,
  randomBearerToken,
  serverVariables,
  startHttpServer,
} from "./server-process.js";

/** The two transports a client reaches the server by. */
export const TRANSPORTS = ["stdio", "http"] as const;
/** One of {@link TRANSPORTS}. */
export type Transport = (typeof TRANSPORTS)[number];

/** A running server with a connected client. */
export interface ToolServer {
  readonly client: Client;
  /** The server's data directory, where its audit log is. */
  readonly dataPath: string;
  /** Disconnects, stops the server and removes its data directory. */
  close(): Promise<void>;
}

/** A tool call's outcome: the structured result, or the error the tool returned. */
export interface ToolOutcome<Output> {
  readonly isError: boolean;
  readonly output: Output;
  readonly error: Record<string, unknown>;
}

/**
 * Starts the built server on a transport at a tier and connects a client to it.
 *
 * @param transport - `stdio`, or `http` on loopback with a fresh bearer token.
 * @param tier - The server's tier.
 * @returns The client, the data directory and how to stop both.
 */
export async function startToolServer(transport: Transport, tier: Tier): Promise<ToolServer> {
  const data = freshDataDirectory();
  if (transport === "stdio") {
    const server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: tier }));
    return { client: server.client, dataPath: data.path, close: closing([server.close], data) };
  }
  const token = randomBearerToken();
  const variables = { ORCA_MCP_TIER: tier, MCP_HTTP_BEARER_TOKEN: token };
  const http = await startHttpServer(serverVariables(data.path, variables));
  const connection = await connectHttpClient(http.url, token);
  return {
    client: connection.client,
    dataPath: data.path,
    close: closing([connection.close, http.stop], data),
  };
}

/** Runs the stops in order, then removes the data directory. */
function closing(
  stops: ReadonlyArray<() => Promise<void>>,
  data: { remove(): void },
): () => Promise<void> {
  return async () => {
    for (const stop of stops) {
      await stop();
    }
    data.remove();
  };
}

/**
 * Calls a tool and keeps its result or its error.
 *
 * @param client - A connected client.
 * @param name - The tool.
 * @param args - Its arguments.
 * @returns Whether it failed, its structured output and its error.
 */
export async function callTool<Output = Record<string, unknown>>(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome<Output>> {
  const result = await client.callTool({ name, arguments: args });
  const [block] = (result.content ?? []) as Array<{ text?: string }>;
  const isError = result.isError === true;
  const error = isError ? (JSON.parse(block?.text ?? "{}").error ?? {}) : {};
  return { isError, output: result.structuredContent as Output, error };
}

/** The fields of an audit record these helpers read. */
interface AuditLine {
  readonly operation?: unknown;
  readonly event?: unknown;
  readonly decision?: unknown;
}

/** The server's audit records, in order. */
function auditLines(dataPath: string): AuditLine[] {
  return auditText(dataPath)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine);
}

/** True for the record of a denial: the gate refused, so nothing ran. */
function isDenial(line: AuditLine): boolean {
  return line.event === "decision" && line.decision === "denied";
}

/** The operation a record names, when it names one. */
function operationsOf(lines: readonly AuditLine[]): string[] {
  return lines
    .map((line) => line.operation)
    .filter((operation): operation is string => typeof operation === "string");
}

/**
 * The operations the gate allowed, such as `cli:terminal send`, in order: every audit record but
 * a denial and an outcome. The gate also records a denial, including one at a tool's pre-check.
 * Outcomes are left out because the server queues them and writes them after the call's result
 * may have reached the client, whereas an allowed call's decision is on disk before the call runs:
 * read right after a call, this list is already complete.
 *
 * @param dataPath - The server's data directory.
 * @returns One entry per allowed decision, or other record but an outcome, that names an operation.
 */
export function actedOperations(dataPath: string): string[] {
  return operationsOf(auditLines(dataPath).filter((line) => !isDenial(line) && !isOutcome(line)));
}

/** True for a call's outcome record, which the server writes after the call's result. */
function isOutcome(line: AuditLine): boolean {
  return line.event === "outcome";
}

/**
 * The operations the gate refused, in order, from their denial records.
 *
 * @param dataPath - The server's data directory.
 * @returns One entry per denial that names an operation.
 */
export function refusedOperations(dataPath: string): string[] {
  return operationsOf(auditLines(dataPath).filter(isDenial));
}
