import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openOAuthDatabase } from "./auth/oauth/oauth-database.js";
import { resolveDataLayout } from "./config/data-layout.js";
import { REDACTED } from "./redaction.js";
import { writeStandInOrca } from "./test-support/gate/stand-in-orca.js";
import { SHUTDOWN_DEADLINE_MS } from "./transport/lifecycle.js";
import { SERVER_VERSION } from "./version.js";

/** Inside the repository, so the bundle's external imports resolve; far from orca-pin.json. */
const BUILD_PARENT = join("node_modules", ".cache");
const BUILD_TIMEOUT_MS = 60_000;
const EXECUTABLE_MODE = 0o755;
/** What an Orca with no saved pairings answers to `environment list --json`. */
const EMPTY_ENVIRONMENT_LIST = JSON.stringify({
  id: "local",
  ok: true,
  result: { environments: [] },
  _meta: { runtimeId: "local" },
});

/**
 * Preloaded into the server with `--require`. It wraps the stream `pino.destination` opens, and the
 * moment the logger hands that stream the ready line, the process sends itself SIGTERM, before the
 * stream's `write` returns: the earliest a supervisor watching stderr could act on "ready". The hook
 * sits on the logger's call, not on the file write, because the stream may hold a line back while
 * an earlier one is still being written. Sending a signal to oneself delivers it before `kill`
 * returns, so the outcome does not depend on timing: a server with no shutdown handler installed yet
 * dies of the signal, and one with its handlers in place shuts down cleanly.
 */
const SIGNAL_ON_READY_PRELOAD = [
  'const pino = require("pino");',
  "const openDestination = pino.destination;",
  "let isSent = false;",
  "pino.destination = function (...args) {",
  "  const stream = openDestination.apply(this, args);",
  "  const write = stream.write;",
  "  stream.write = function (data) {",
  "    const result = write.call(this, data);",
  `    if (!isSent && String(data).includes('"msg":"better-orca-mcp ready"')) {`,
  "      isSent = true;",
  '      process.kill(process.pid, "SIGTERM");',
  "    }",
  "    return result;",
  "  };",
  "  return stream;",
  "};",
].join("\n");

/** A fake operator password, long enough for the configuration's minimum. */
const FAKE_OPERATOR_PASSWORD = "fake-operator-password-for-tests";
const PERMISSION_BITS = 0o777;
const PRIVATE_FILE_MODE = 0o600;

/** How long to wait for the audit file to show a record. */
const AUDIT_WAIT_MS = 10_000;
const AUDIT_POLL_MS = 25;

let buildDirectory = "";

/** A stand-in Orca CLI that answers every command with an empty environment list. */
function writeFakeCli(directory: string): string {
  const path = join(directory, "fake-orca");
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' '${EMPTY_ENVIRONMENT_LIST}'\n`);
  chmodSync(path, EXECUTABLE_MODE);
  return path;
}

/**
 * Runs the built entry point from the system's temporary directory, as the image's defaults would:
 * HTTP with no token or opt-out, which the server itself refuses. Only the given variables and
 * PATH reach it, so no ambient Orca variable does, and the fake CLI stands in for Orca. `extra`
 * adds or replaces variables.
 */
function runBuiltEntry(
  argv: readonly string[],
  dataDirectory = join(buildDirectory, "data"),
  extra: Record<string, string> = {},
) {
  return spawnSync(process.execPath, [join(buildDirectory, "index.js"), ...argv], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      MCP_TRANSPORT: "http",
      ORCA_CLI_PATH: writeFakeCli(buildDirectory),
      ORCA_MCP_DATA_DIR: dataDirectory,
      ...extra,
    },
  });
}

beforeAll(async () => {
  mkdirSync(BUILD_PARENT, { recursive: true });
  buildDirectory = resolve(mkdtempSync(join(BUILD_PARENT, "entry-build-")));
  // The project's own tsup.config.ts, with only the output directory changed.
  await build({ outDir: buildDirectory, silent: true });
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  rmSync(buildDirectory, { recursive: true, force: true });
});

describe("the built entry point, run from another directory", () => {
  it("prints the version", () => {
    const run = runBuiltEntry(["--version"]);

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(`${SERVER_VERSION}\n`);
  });

  it("runs doctor --json without transport settings and reports no targets", () => {
    const run = runBuiltEntry(["doctor", "--json"]);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    // The fake CLI prints the same JSON for every command, `--version` included, so its version
    // is unknown, and what it printed is not shown.
    const report = JSON.parse(run.stdout);
    expect(report.targets).toEqual([]);
    expect(report.orcaCli).toMatchObject({ found: true, comparedWithPin: "unknown" });
    expect(run.stdout).not.toContain("environments");
  });

  it("runs pair list --json without transport settings and lists nothing", () => {
    const run = runBuiltEntry(["pair", "list", "--json"]);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ targets: [], skipped: [] });
  });

  it("runs grants list without transport settings and says there is no OAuth store yet", () => {
    const run = runBuiltEntry(["grants", "list"], mkdtempSync(join(buildDirectory, "no-oauth-")));

    expect(run.stdout).toBe("");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("No OAuth database in ORCA_MCP_DATA_DIR");
  });

  it("runs oauth unlock without transport settings against an existing OAuth store", () => {
    const dataDirectory = mkdtempSync(join(buildDirectory, "oauth-"));
    const layout = resolveDataLayout(dataDirectory);
    mkdirSync(layout.oauth, { recursive: true });
    openOAuthDatabase(layout.oauthDatabase).close();

    const run = runBuiltEntry(["oauth", "unlock"], dataDirectory);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("Sign-in was not locked.\n");
  });

  it("still refuses to start the HTTP server without authentication", () => {
    const run = runBuiltEntry([]);

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("MCP_HTTP_BEARER_TOKEN");
  });

  it("names each missing OAuth setting in a fatal line that reads whole", () => {
    const run = runBuiltEntry([], undefined, { MCP_OAUTH_ENABLED: "true" });

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(
      "Fatal: Invalid environment configuration: MCP_PUBLIC_URL is required when MCP_OAUTH_ENABLED=true; MCP_OAUTH_OPERATOR_PASSWORD is required when MCP_OAUTH_ENABLED=true\n",
    );
    expect(run.stderr).not.toContain(REDACTED);
  });
});

/** The variables a stdio server gets: the stand-in CLI and a fresh data directory, nothing ambient. */
function stdioVariables(extra: Record<string, string> = {}): Record<string, string> {
  const directory = mkdtempSync(join(buildDirectory, "stdio-"));
  return {
    PATH: process.env.PATH ?? "",
    MCP_TRANSPORT: "stdio",
    ORCA_CLI_PATH: writeStandInOrca(directory).path,
    ORCA_MCP_DATA_DIR: join(directory, "data"),
    ...extra,
  };
}

/** Starts the built entry point in stdio mode from another directory and connects a client. */
async function connectBuiltStdio(env: Record<string, string>): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(buildDirectory, "index.js")],
    cwd: tmpdir(),
    env,
    stderr: "pipe",
  });
  const client = new Client(
    { name: "composition-test", version: "0.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(transport);
  return client;
}

/** The audit records in a data directory's audit file, once one for the given tool is there. */
async function auditRecordsFor(
  dataDirectory: string,
  tool: string,
): Promise<Record<string, unknown>[]> {
  const path = join(dataDirectory, "audit", "audit.log");
  const deadline = Date.now() + AUDIT_WAIT_MS;
  while (Date.now() < deadline) {
    const records = existsSync(path)
      ? readFileSync(path, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
    if (records.some((record) => record.tool === tool && record.event === "outcome")) {
      return records;
    }
    await new Promise((resolve) => setTimeout(resolve, AUDIT_POLL_MS));
  }
  throw new Error("no audit outcome record appeared");
}

/** How a server process ended, and what it wrote to stderr. */
interface ServerExit {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
}

/** Runs the built entry point with {@link SIGNAL_ON_READY_PRELOAD} until it exits. */
async function runSignalledOnReady(env: Record<string, string>): Promise<ServerExit> {
  const preload = join(buildDirectory, "signal-on-ready.cjs");
  writeFileSync(preload, SIGNAL_ON_READY_PRELOAD);
  const child = spawn(process.execPath, ["--require", preload, join(buildDirectory, "index.js")], {
    cwd: tmpdir(),
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  return new Promise((resolveExit) => {
    child.on("close", (status, signal) => resolveExit({ status, signal, stderr }));
  });
}

/** A 2025-era `initialize` request, as one line of the stdio protocol. */
const INITIALIZE_LINE = `${JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "stdin-close-test", version: "0.0.0" },
  },
})}\n`;

/** How a server process ended after its stdin closed, and how long that took. */
interface StdinCloseRun extends ServerExit {
  readonly exitMs: number;
}

/**
 * Starts the built entry point over stdio, sends `initialize`, waits for its answer, then closes
 * stdin as a client that leaves would, and waits for the process to end.
 */
async function runUntilStdinCloses(env: Record<string, string>): Promise<StdinCloseRun> {
  const child = spawn(process.execPath, [join(buildDirectory, "index.js")], {
    cwd: tmpdir(),
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  const answered = new Promise((resolveAnswer) => child.stdout.once("data", resolveAnswer));
  const exited = new Promise<{ status: number | null; signal: NodeJS.Signals | null }>(
    (resolveExit) => child.on("close", (status, signal) => resolveExit({ status, signal })),
  );
  child.stdin.write(INITIALIZE_LINE);
  await answered;
  const closedAt = Date.now();
  child.stdin.end();
  const { status, signal } = await exited;
  return { status, signal, stderr, exitMs: Date.now() - closedAt };
}

/** A loopback port that was free a moment ago, for an HTTP server under test. */
async function freeLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  await new Promise((resolveClose) => server.close(resolveClose));
  if (address === null || typeof address === "string") throw new Error("no port was assigned");
  return address.port;
}

describe("the built entry point serving stdio, run from another directory", () => {
  it("lists the tools and prompts and answers orca_targets through the policy gate, writing an audit record", async () => {
    const env = stdioVariables();
    const client = await connectBuiltStdio(env);

    try {
      const { tools } = await client.listTools();
      const { prompts } = await client.listPrompts();
      const result = await client.callTool({ name: "orca_targets", arguments: {} });

      expect(tools.map((tool) => tool.name)).toEqual([
        "orca_targets",
        "orca_worktree_list",
        "orca_fleet_status",
        "orca_agent_list",
        "orca_agent_read",
        "orca_events_since",
        "orca_session_search",
        "orca_agent_send",
        "orca_agent_wait",
        "orca_agent_respond",
        "orca_work_start",
        "orca_search",
        "orca_describe",
        "orca_run_read",
        "orca_run_write",
        "orca_run_page",
        "orca_execute",
      ]);
      expect(prompts.map((prompt) => prompt.name)).toEqual([
        "status-roundup",
        "unblock-agents",
        "kick-off-work",
        "recall-decision",
      ]);
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        targets: [
          { name: "local", kind: "local", health: { healthy: true } },
          { name: "harness", kind: "paired", health: { healthy: true } },
        ],
      });
      const records = await auditRecordsFor(env.ORCA_MCP_DATA_DIR ?? "", "orca_targets");
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            tool: "orca_targets",
            target: "harness",
            operation: "cli:status",
          }),
        ]),
      );
    } finally {
      await client.close();
    }
  });

  it("hides a target outside ORCA_MCP_TARGETS", async () => {
    const client = await connectBuiltStdio(stdioVariables({ ORCA_MCP_TARGETS: "local" }));

    try {
      const result = await client.callTool({
        name: "orca_targets",
        arguments: { checkHealth: false },
      });

      expect(result.structuredContent).toMatchObject({ targets: [{ name: "local" }] });
      expect(JSON.stringify(result)).not.toContain("harness");
    } finally {
      await client.close();
    }
  });

  it("closes the transport and the audit log on a SIGTERM sent the moment it logs ready", async () => {
    const env = stdioVariables();

    const run = await runSignalledOnReady(env);

    expect(run).toMatchObject({ status: 0, signal: null });
    expect(run.stderr).toContain("better-orca-mcp ready");
    expect(run.stderr).toContain('"signal":"SIGTERM","msg":"Shutting down"');
    expect(run.stderr).toContain("Stopped");
  });

  it("shuts down in order and exits within the deadline when the client closes stdin", async () => {
    const run = await runUntilStdinCloses(stdioVariables());

    expect(run).toMatchObject({ status: 0, signal: null });
    expect(run.exitMs).toBeLessThan(SHUTDOWN_DEADLINE_MS);
    expect(run.stderr).toContain('"cause":"client_gone","msg":"Shutting down"');
    expect(run.stderr).toContain("Stopped");
  });

  it.each([
    ["ORCA_MCP_DENY", "shell:ls", "ORCA_MCP_DENY entry 1"],
    ["ORCA_MCP_TARGETS", "local,Not A Name", "ORCA_MCP_TARGETS entry 2"],
  ])("stops before serving when %s is invalid", (variable, value, named) => {
    const run = spawnSync(process.execPath, [join(buildDirectory, "index.js")], {
      cwd: tmpdir(),
      encoding: "utf8",
      input: "",
      env: stdioVariables({ [variable]: value }),
    });

    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain(named);
    expect(run.stderr).not.toContain("ready");
  });
});

describe("the built entry point serving HTTP, run from another directory", () => {
  it("closes the transport and the audit log on a SIGTERM sent the moment it logs ready", async () => {
    const env = stdioVariables({
      MCP_TRANSPORT: "http",
      MCP_HTTP_PORT: String(await freeLoopbackPort()),
      MCP_HTTP_ALLOW_UNAUTHENTICATED: "true",
    });

    const run = await runSignalledOnReady(env);

    expect(run).toMatchObject({ status: 0, signal: null });
    expect(run.stderr).toContain("better-orca-mcp ready");
    expect(run.stderr).toContain('"signal":"SIGTERM","msg":"Shutting down"');
    expect(run.stderr).toContain("Stopped");
  });
});

/** A built HTTP server, running until stopped. */
interface RunningServer {
  /** What it has written to stderr so far. */
  stderr(): string;
  /** Sends SIGTERM and resolves with the exit status. */
  stop(): Promise<number | null>;
}

/** Starts the built entry point and resolves once it logs ready; rejects if it exits first. */
async function startBuiltServer(env: Record<string, string>): Promise<RunningServer> {
  const child = spawn(process.execPath, [join(buildDirectory, "index.js")], {
    cwd: tmpdir(),
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  const exited = new Promise<number | null>((resolveExit) => child.on("close", resolveExit));
  await new Promise<void>((resolveReady, rejectReady) => {
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.includes("better-orca-mcp ready")) resolveReady();
    });
    exited.then(() => rejectReady(new Error("the server exited before it was ready")));
  });
  return {
    stderr: () => stderr,
    stop: async () => {
      child.kill("SIGTERM");
      return await exited;
    },
  };
}

describe("the built entry point serving HTTP with OAuth, run from another directory", () => {
  it("asks for a token on /mcp, points at its metadata, and keeps its store private", async () => {
    const port = await freeLoopbackPort();
    const origin = `http://127.0.0.1:${port}`;
    const env = stdioVariables({
      MCP_TRANSPORT: "http",
      MCP_HTTP_PORT: String(port),
      MCP_OAUTH_ENABLED: "true",
      MCP_PUBLIC_URL: origin,
      MCP_OAUTH_OPERATOR_PASSWORD: FAKE_OPERATOR_PASSWORD,
    });
    const server = await startBuiltServer(env);
    const dataDirectory = env.ORCA_MCP_DATA_DIR ?? "";

    const mcp = await fetch(`${origin}/mcp`, { method: "POST", body: "{}" });
    const resource = await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`);
    const issuer = await fetch(`${origin}/.well-known/oauth-authorization-server`);
    const status = await server.stop();

    expect(mcp.status).toBe(401);
    expect(mcp.headers.get("www-authenticate")).toContain(
      `resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(resource.status).toBe(200);
    expect(((await issuer.json()) as { issuer?: string }).issuer).toBe(origin);
    for (const file of ["oauth.sqlite", "keys.json"]) {
      expect(statSync(join(dataDirectory, "oauth", file)).mode & PERMISSION_BITS).toBe(
        PRIVATE_FILE_MODE,
      );
    }
    expect(server.stderr()).toContain('"oauth":true');
    expect(server.stderr()).not.toContain(FAKE_OPERATOR_PASSWORD);
    expect(status).toBe(0);
  });

  it("ignores OAuth on stdio, and says so", async () => {
    const env = stdioVariables({
      MCP_OAUTH_ENABLED: "true",
      MCP_PUBLIC_URL: "https://orca.example.com",
      MCP_OAUTH_OPERATOR_PASSWORD: FAKE_OPERATOR_PASSWORD,
    });

    const run = await runSignalledOnReady(env);

    expect(run).toMatchObject({ status: 0, signal: null });
    expect(run.stderr).toContain("MCP_OAUTH_ENABLED=true is ignored");
    expect(existsSync(join(env.ORCA_MCP_DATA_DIR ?? "", "oauth", "oauth.sqlite"))).toBe(false);
  });
});
