import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeStandInOrca } from "./test-support/gate/stand-in-orca.js";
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
 * PATH reach it, so no ambient Orca variable does, and the fake CLI stands in for Orca.
 */
function runBuiltEntry(argv: readonly string[]) {
  return spawnSync(process.execPath, [join(buildDirectory, "index.js"), ...argv], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      MCP_TRANSPORT: "http",
      ORCA_CLI_PATH: writeFakeCli(buildDirectory),
      ORCA_MCP_DATA_DIR: join(buildDirectory, "data"),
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
    expect(JSON.parse(run.stdout)).toEqual({ targets: [] });
  });

  it("runs pair list --json without transport settings and lists nothing", () => {
    const run = runBuiltEntry(["pair", "list", "--json"]);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ targets: [], skipped: [] });
  });

  it("still refuses to start the HTTP server without authentication", () => {
    const run = runBuiltEntry([]);

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("MCP_HTTP_BEARER_TOKEN");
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

describe("the built entry point serving stdio, run from another directory", () => {
  it("lists the tools and answers orca_targets through the policy gate, writing an audit record", async () => {
    const env = stdioVariables();
    const client = await connectBuiltStdio(env);

    try {
      const { tools } = await client.listTools();
      const result = await client.callTool({ name: "orca_targets", arguments: {} });

      expect(tools.map((tool) => tool.name)).toEqual([
        "orca_targets",
        "orca_worktree_list",
        "orca_fleet_status",
        "orca_agent_list",
        "orca_agent_read",
        "orca_session_search",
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

  it("closes the transport and the audit log on SIGTERM and exits with status 0", async () => {
    const child = spawn(process.execPath, [join(buildDirectory, "index.js")], {
      cwd: tmpdir(),
      env: stdioVariables(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    const ready = new Promise<void>((resolveReady) => {
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
        if (stderr.includes("ready")) resolveReady();
      });
    });
    const exited = new Promise<number | null>((resolveExit) => child.on("exit", resolveExit));

    await ready;
    child.kill("SIGTERM");
    const status = await exited;

    expect(status).toBe(0);
    expect(stderr).toContain("Stopped");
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
