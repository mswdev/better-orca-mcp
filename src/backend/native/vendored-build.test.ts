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

/**
 * Runs in the same way: through the built client, opens a call socket and a stream socket to a
 * loopback server that sends two pings and two data frames in one write, and reports the frame
 * events of each, whether two of them were handled in one loop turn, the permessage-deflate offer
 * of each handshake, and how a dial ends against a server that answers with the extension anyway.
 */
const FRAME_TURNS_SCRIPT = `
import { VENDORED_ORCA_CLIENT } from "./orca-client.js";
import { hasSharedTurn, pingFrame, recordFrameTurns, startOneChunkServer, textFrame } from "./one-chunk-frames.js";

const frames = [pingFrame("1"), pingFrame("2"), textFrame("{}"), textFrame("{}")];
const connectionTo = (url) => ({ endpoint: url, hostPublicKeyB64: Buffer.alloc(32, 1).toString("base64"), credential: "not-a-real-device-token" });
const callOn = (url) => VENDORED_ORCA_CLIENT.sendRemoteRuntimeRequestOnSocket(connectionTo(url), "status.get", {}, 2000, undefined, undefined, undefined, []);
const streamOn = (url) => VENDORED_ORCA_CLIENT.subscribeRemoteRuntimeTransport(connectionTo(url), "agentSession.subscribeStatus", {}, 2000, { onResponse() {}, onError() {} });
const report = (turns) => ({ events: turns.slice(0, 3).map((entry) => entry.event), sharedTurn: hasSharedTurn(turns) });
const refusal = (dial) => dial.then(() => "opened", (error) => error.code);

async function check(open) {
  const server = await startOneChunkServer(frames);
  const turns = await recordFrameTurns(() => open(server.url), 3, 2000);
  const forcing = await startOneChunkServer(frames, { extensions: "permessage-deflate" });
  const forced = await refusal(open(forcing.url));
  await server.close();
  await forcing.close();
  const offers = server.handshakes.map((headers) => headers["sec-websocket-extensions"] ?? null);
  return { ...report(turns), offers, forced };
}

console.log(JSON.stringify({ call: await check(callOn), stream: await check(streamOn) }));
process.exit(0);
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
        "one-chunk-frames": join(REPOSITORY_ROOT, "src/test-support/native/one-chunk-frames.ts"),
      },
      outDir,
    });
    // Packages stay external, as in the server's own build; they resolve from node_modules.
    symlinkSync(join(REPOSITORY_ROOT, "node_modules"), join(outDir, "node_modules"), "dir");
    writeFileSync(join(outDir, "check.mjs"), CHECK_SCRIPT);
    writeFileSync(join(outDir, "frame-turns.mjs"), FRAME_TURNS_SCRIPT);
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

  it(
    "handles one frame per loop turn and offers no permessage-deflate on the built client's call and stream sockets",
    async () => {
      const { stdout } = await run(process.execPath, [join(outDir, "frame-turns.mjs")], {
        cwd: elsewhere,
      });

      const expected = {
        events: ["ping", "ping", "message"],
        sharedTurn: false,
        offers: [null],
        forced: "remote_runtime_unavailable",
      };
      expect(JSON.parse(stdout.trim())).toEqual({ call: expected, stream: expected });
    },
    BUILD_TIMEOUT_MS,
  );

  it("imports ws once, in the module the vendored client's sockets are built from", () => {
    for (const entry of ["native-backend.js", "orca-client.js"]) {
      const built = readFileSync(join(outDir, entry), "utf8");

      expect(built.split('from "ws"').length - 1).toBe(1);
      expect(built).toContain("// src/backend/native/socket/deferred-web-socket.ts");
    }
  });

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
