/**
 * TEST SUPPORT ONLY: starts the server from its real entry point (`src/index.ts`, through tsx, as
 * the runner has no build) in a child process, and connects a real MCP client to it over stdio
 * or Streamable HTTP. For the container integration harness: the server reaches the harness
 * Orca server through the runner's own pairing. The child gets only the variables named here,
 * never the runner's ambient environment.
 */
import { type ChildProcessByStdio, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { waitFor } from "../_shared/wait-for.js";
import { assertInsideRunner } from "../orca-cli.js";

/** The server's own entry point, run from source. */
const ENTRY = ["--import", "tsx", "src/index.ts"];
const LOOPBACK = "127.0.0.1";
/** The protocol era the clients pin. */
const MODERN_CLIENT = { versionNegotiation: { mode: { pin: "2026-07-28" } } } as const;
const CLIENT_INFO = { name: "integration-client", version: "0.0.0" };
/** Random bytes in a bearer token; hex-encoded it is twice as long, over the 32-character minimum. */
const TOKEN_BYTES = 32;

/** A data directory for one server, removed by `remove`. */
export interface DataDirectory {
  readonly path: string;
  remove(): void;
}

/**
 * A fresh, empty data directory for one server's audit log.
 *
 * @returns Its path and a remover.
 */
export function freshDataDirectory(): DataDirectory {
  const path = mkdtempSync(join(tmpdir(), "server-data-"));
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}

/**
 * The variables a server child gets: `PATH` and `HOME`, the runner's Orca CLI and Orca store, a
 * data directory, and the overrides given. Nothing else from the runner's environment.
 *
 * @param dataDirectory - The server's data directory (`ORCA_MCP_DATA_DIR`).
 * @param overrides - Transport, tier, allow-list and so on.
 * @returns The child's whole environment.
 */
export function serverVariables(
  dataDirectory: string,
  overrides: Readonly<Record<string, string>> = {},
): Record<string, string> {
  assertInsideRunner();
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    ORCA_CLI_PATH: process.env.ORCA_CLI_PATH ?? "",
    ORCA_USER_DATA_PATH: process.env.ORCA_USER_DATA_PATH ?? "",
    ORCA_MCP_DATA_DIR: dataDirectory,
    MCP_TRANSPORT: "stdio",
    LOG_LEVEL: "info",
    ...overrides,
  };
}

/** A connected client and how to stop it. */
export interface ServerConnection {
  readonly client: Client;
  close(): Promise<void>;
}

/**
 * Starts the server over stdio and connects a client to it.
 *
 * @param variables - The child's whole environment (see {@link serverVariables}).
 * @returns The client; closing it ends the server.
 */
export async function connectStdioServer(
  variables: Record<string, string>,
): Promise<ServerConnection> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ENTRY,
    cwd: process.cwd(),
    env: variables,
    stderr: "ignore",
  });
  const client = new Client(CLIENT_INFO, MODERN_CLIENT);
  await client.connect(transport);
  return { client, close: () => client.close() };
}

/** A server listening over HTTP. */
export interface HttpServer {
  /** The MCP endpoint. */
  readonly url: URL;
  /** Stops the server and waits for it to exit. */
  stop(): Promise<void>;
  /** Everything the server has written to standard error so far: its log lines. */
  logText(): string;
}

/**
 * A bearer token for one test server. It goes to the server by environment and to the client by
 * header; tests never print it.
 *
 * @returns A random token.
 */
export function randomBearerToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

/**
 * Starts the server over HTTP on a free loopback port, and waits for its ready line.
 *
 * @param variables - The child's environment; the HTTP settings are added here.
 * @returns The endpoint and a stopper.
 */
export async function startHttpServer(variables: Record<string, string>): Promise<HttpServer> {
  const port = await freePort();
  const child = spawn(process.execPath, ENTRY, {
    cwd: process.cwd(),
    env: {
      ...variables,
      MCP_TRANSPORT: "http",
      MCP_HTTP_HOST: LOOPBACK,
      MCP_HTTP_PORT: String(port),
    },
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  await waitFor(async () => (stderr.includes('"msg":"better-orca-mcp ready"') ? true : undefined), {
    waitingFor: "the HTTP server's ready line",
  });
  return {
    url: new URL(`http://${LOOPBACK}:${port}/mcp`),
    stop: () => stopChild(child),
    logText: () => stderr,
  };
}

/**
 * Connects a client to an HTTP server with a bearer token.
 *
 * @param url - The MCP endpoint.
 * @param token - The bearer token.
 * @returns The client.
 */
export async function connectHttpClient(url: URL, token: string): Promise<ServerConnection> {
  const headers = { Authorization: `Bearer ${token}` };
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } });
  const client = new Client(CLIENT_INFO, MODERN_CLIENT);
  await client.connect(transport);
  return { client, close: () => client.close() };
}

/**
 * The audit records in a data directory, once the given number of `outcome` records for a tool
 * are there.
 *
 * @param dataDirectory - The server's data directory.
 * @param tool - The tool whose calls are awaited.
 * @param outcomes - How many outcome records to wait for.
 * @returns Every record in the file.
 */
export function auditRecordsAfter(
  dataDirectory: string,
  tool: string,
  outcomes: number,
): Promise<Record<string, unknown>[]> {
  const path = join(dataDirectory, "audit", "audit.log");
  return waitFor(
    async () => {
      const records = readRecords(path);
      const found = records.filter((record) => record.tool === tool && record.event === "outcome");
      return found.length >= outcomes ? records : undefined;
    },
    { waitingFor: `${outcomes} audit outcome record(s) for ${tool}` },
  );
}

/**
 * The audit records in a data directory, once every call the file shows as allowed has its
 * outcome there too. The server writes an allowed call's decision before the call runs but queues
 * its outcome (`AuditLog.record`), so a call's result can reach the client before its outcome
 * reaches the file. After calls whose outcomes a test expects, or searches for secrets, read the
 * file through this rather than {@link auditText}.
 *
 * @param dataDirectory - The server's data directory.
 * @returns Every record in the file.
 */
export function settledAuditRecords(dataDirectory: string): Promise<Record<string, unknown>[]> {
  const path = join(dataDirectory, "audit", "audit.log");
  return waitFor(
    async () => {
      const records = readRecords(path);
      return hasEveryOutcome(records) ? records : undefined;
    },
    { waitingFor: "an audit outcome record for every allowed call" },
  );
}

/**
 * The audit records in a data directory, once each subscription named has its `ended` record
 * there. The gate records a subscription's end without waiting for the write (`endRecorder` in
 * `src/policy/engine/policy-gate.ts`), so a test that reads ends soon after a stream ended, or
 * after the server stopped, reads them through this rather than {@link auditText}.
 *
 * @param dataDirectory - The server's data directory.
 * @param subscriptionIds - The subscriptions whose ends the test reads.
 * @returns Every record in the file.
 */
export function settledSubscriptionEnds(
  dataDirectory: string,
  subscriptionIds: readonly unknown[],
): Promise<Record<string, unknown>[]> {
  const path = join(dataDirectory, "audit", "audit.log");
  return waitFor(
    async () => {
      const records = readRecords(path);
      const ended = new Set(
        records.filter(isSubscriptionEnd).map((record) => record.subscriptionId),
      );
      return subscriptionIds.every((id) => ended.has(id)) ? records : undefined;
    },
    { waitingFor: `an audit "ended" record for each of ${subscriptionIds.length} subscription(s)` },
  );
}

/** Whether a record is the end of one of the server's subscriptions. */
function isSubscriptionEnd(record: Record<string, unknown>): boolean {
  return record.event === "subscription" && record.phase === "ended";
}

/**
 * The raw text of a data directory's audit file, once every allowed call in it has its outcome
 * there too ({@link settledAuditRecords}).
 *
 * @param dataDirectory - The server's data directory.
 * @returns The file's text, or an empty string when there is no record.
 */
export async function settledAuditText(dataDirectory: string): Promise<string> {
  await settledAuditRecords(dataDirectory);
  return auditText(dataDirectory);
}

/**
 * The raw text of a data directory's audit file, as it is now: a call's outcome may not be in it
 * yet ({@link settledAuditText}).
 *
 * @param dataDirectory - The server's data directory.
 * @returns The file's text, or an empty string before the first record.
 */
export function auditText(dataDirectory: string): string {
  const path = join(dataDirectory, "audit", "audit.log");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/** The fields of an audit record that tell whether a call has ended. */
export interface CallRecordFields {
  readonly event?: unknown;
  readonly decision?: unknown;
  readonly callId?: unknown;
}

/**
 * Whether every allowed decision among the records has an outcome with the same call id: once
 * true, the file holds every outcome of the calls it shows as allowed.
 *
 * @param records - Audit records, in any order.
 * @returns True when no allowed call is still without its outcome.
 */
export function hasEveryOutcome(records: readonly CallRecordFields[]): boolean {
  const ended = new Set(records.filter(isOutcomeRecord).map((record) => record.callId));
  return records
    .filter((record) => record.event === "decision" && record.decision === "allowed")
    .every((record) => ended.has(record.callId));
}

/** Whether a record is a call's outcome. */
function isOutcomeRecord(record: CallRecordFields): boolean {
  return record.event === "outcome";
}

/** Every JSON line in a file, or none when it does not exist yet. */
function readRecords(path: string): Record<string, unknown>[] {
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** A loopback port nothing listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, LOOPBACK, () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/** Sends SIGTERM and waits for the child to exit. */
function stopChild(child: ChildProcessByStdio<Writable, null, Readable>): Promise<void> {
  if (child.exitCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}
