import { execFile } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import projectConfig from "../../../tsup.config.js";

const run = promisify(execFile);
const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../..");
/** Building and starting a child Node process takes a few seconds on a slow runner. */
const BUILD_TIMEOUT_MS = 60_000;

/**
 * Runs in a separate Node process from an unrelated working directory: imports the built modules,
 * reads a constant that only the vendored Orca client defines, constructs the backend, and opens a
 * WebSocket from `ws` to a loopback server of its own.
 */
const CHECK_SCRIPT = `
import { WebSocket, WebSocketServer } from "ws";
import { NativeBackend } from "./native-backend.js";
import { RUNTIME_PROTOCOL_VERSION, RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY } from "./orca-client.js";

const backend = new NativeBackend({ orcaUserDataPath: "/path/to/data", defaults: { timeoutMs: 1000, outputLimitBytes: 1000 }, dialConcurrency: 1 });
const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await new Promise((resolve) => server.once("listening", resolve));
const socket = new WebSocket("ws://127.0.0.1:" + server.address().port);
const opened = await new Promise((resolve, reject) => { socket.once("open", () => resolve(true)); socket.once("error", reject); });
socket.close();
server.close();
console.log(JSON.stringify({ protocolVersion: RUNTIME_PROTOCOL_VERSION, capability: RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY, kind: backend.kind, opened }));
`;

describe("the native backend, built with the project's tsup config", () => {
  let outDir: string;
  let elsewhere: string;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), "native-build-"));
    elsewhere = mkdtempSync(join(tmpdir(), "native-run-"));
    await build({
      ...projectConfig,
      config: false,
      silent: true,
      entry: {
        "native-backend": join(REPOSITORY_ROOT, "src/backend/native/backend/native-backend.ts"),
        "orca-client": join(REPOSITORY_ROOT, "src/backend/native/orca-client.ts"),
      },
      outDir,
    });
    // Packages stay external, as in the server's own build; they resolve from node_modules.
    symlinkSync(join(REPOSITORY_ROOT, "node_modules"), join(outDir, "node_modules"), "dir");
    writeFileSync(join(outDir, "check.mjs"), CHECK_SCRIPT);
  }, BUILD_TIMEOUT_MS);

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  });

  it(
    "runs under node from another directory, with the vendored client inside it",
    async () => {
      const { stdout } = await run(process.execPath, [join(outDir, "check.mjs")], {
        cwd: elsewhere,
      });

      const report = JSON.parse(stdout.trim()) as Record<string, unknown>;
      expect(report).toEqual({
        protocolVersion: expect.any(Number),
        capability: "rpc.staged-reply.v1",
        kind: "native",
        opened: true,
      });
    },
    BUILD_TIMEOUT_MS,
  );

  it("inlines the vendored client and its metadata instead of importing them", () => {
    const built = readdirSync(outDir)
      .filter((name) => name.endsWith(".js"))
      .map((name) => readFileSync(join(outDir, name), "utf8"))
      .join("\n");

    // esbuild marks inlined modules with path comments; an import would name the file instead.
    expect(built).not.toMatch(/(?:from\s*|import\(\s*)["'][^"']*vendored\//);
    expect(built).toContain("// src/backend/native/vendored/orca-client.js");
    expect(built).toContain("rpc.readStagedReply");
    expect(built).toContain("registryMethodCount");
  });
});
