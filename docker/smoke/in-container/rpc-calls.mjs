// Runs inside a one-off container from the image (piped to `node --input-type=module -`): starts
// the image's own server over stdio and asks it to describe one runtime method, to list the
// runtime-method catalog, and to call one method on `local`, where no Orca runs. Then prints, as
// one JSON line, what each answer held and the audit lines the call wrote. Nothing reaches Orca.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const SERVER = "/app/dist/index.js";
const AUDIT_LOG = "/data/audit/audit.log";
const PROTOCOL_VERSION = "2025-11-25";
const GIVE_UP_MS = 30_000;

const REQUESTS = [
  {
    id: 2,
    method: "tools/call",
    params: { name: "orca_describe", arguments: { operation: "rpc:git.diff" } },
  },
  { id: 3, method: "resources/read", params: { uri: "orca://catalog/rpc" } },
  {
    id: 4,
    method: "tools/call",
    params: { name: "orca_run_read", arguments: { target: "local", operation: "rpc:status.get" } },
  },
];

const server = spawn("node", [SERVER], {
  env: { ...process.env, MCP_TRANSPORT: "stdio" },
  stdio: ["pipe", "pipe", "ignore"],
});
const answers = new Map();
let buffered = "";

/** Sends one JSON-RPC message as a line. */
function send(message) {
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

/** The structured content of a tool result, or its first text read as JSON. */
function structured(result) {
  return result?.structuredContent ?? JSON.parse(result?.content?.[0]?.text ?? "null");
}

/** Prints the summary, once the server has closed its audit log and exited. */
function report() {
  const described = structured(answers.get(2));
  const listing = JSON.parse(answers.get(3)?.contents?.[0]?.text ?? "{}");
  const called = structured(answers.get(4));
  let audit = [];
  try {
    audit = readFileSync(AUDIT_LOG, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  } catch {}
  const calls = audit.filter((line) =>
    String(line.operation?.name ?? line.operation).endsWith("status.get"),
  );
  process.stdout.write(
    `${JSON.stringify({
      describedOperation: described?.operation,
      describedSchema: described?.method?.params?.kind,
      listedMethods: Object.values(listing.methodsByClass ?? {}).flat().length,
      callError: called?.error?.code,
      callIsError: answers.get(4)?.isError === true,
      auditKinds: calls.map((line) => line.event ?? line.kind),
    })}\n`,
  );
}

server.on("exit", report);

server.stdout.on("data", (chunk) => {
  buffered += chunk.toString("utf8");
  const lines = buffered.split("\n");
  buffered = lines.pop() ?? "";
  for (const line of lines.filter((entry) => entry.trim().length > 0)) {
    const message = JSON.parse(line);
    answers.set(message.id, message.result ?? { isError: true, error: message.error });
  }
  if (answers.has(1) && !answers.has("sent")) {
    answers.set("sent", true);
    send({ method: "notifications/initialized" });
    for (const request of REQUESTS) {
      send(request);
    }
  }
  if (REQUESTS.every((request) => answers.has(request.id))) {
    // Closing standard input ends the server as a client would, which closes its audit log.
    server.stdin.end();
  }
});

setTimeout(() => {
  process.stdout.write(`${JSON.stringify({ timedOut: true, answered: [...answers.keys()] })}\n`);
  server.kill();
  process.exit(1);
}, GIVE_UP_MS).unref();

send({
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "better-orca-mcp-image-smoke", version: "0.0.0" },
  },
});
