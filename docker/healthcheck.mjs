// Docker HEALTHCHECK probe for the better-orca-mcp image. Exits 0 when healthy, 1 when not.
//
// It sends one `POST /mcp` without credentials over loopback. A server that requires
// authentication must answer 401, which means "up and locked"; any other answer is unhealthy,
// because a locked server that lets an anonymous request through is broken. In the explicit
// unauthenticated mode (MCP_HTTP_ALLOW_UNAUTHENTICATED=true) a 2xx answer means "up", and so does
// 401, because a configured bearer token overrides that mode. Every other status is unhealthy:
// 403 means the server refused the request's Host, which a working probe never causes.
//
// The server answers only Host names on its allow-list (DNS-rebinding protection), whatever
// address it binds: MCP_HTTP_ALLOWED_HOSTS when set, otherwise the loopback names and the host of
// MCP_PUBLIC_URL. So the probe connects to loopback (or the bound address) but sends the first
// listed name as Host, or a loopback name when no list is set.
//
// The request carries no credential, and the one line it prints (kept by Docker in the health
// log) holds only the status or the connection error code. As in the server's own configuration,
// an empty variable (NAME=) counts as unset.
import { request } from "node:http";

const DEFAULT_PORT = "3000";
const LOOPBACK_ADDRESS = "127.0.0.1";
/** Listening on every interface: the probe connects over loopback instead. */
const WILDCARD_ADDRESSES = new Set(["0.0.0.0", "::"]);
/** Below Docker's own 5 s timeout, so the probe reports its own failure. */
const PROBE_TIMEOUT_MS = 4000;
const STATUS_UNAUTHORIZED = 401;
const STATUS_SUCCESS_MIN = 200;
const STATUS_SUCCESS_MAX = 299;
const EXIT_HEALTHY = 0;
const EXIT_UNHEALTHY = 1;
const PING_REQUEST = JSON.stringify({ jsonrpc: "2.0", id: "healthcheck", method: "ping" });

/**
 * Reads one variable, treating an empty value as unset like the server does.
 *
 * @param {NodeJS.ProcessEnv} environment - The server's environment.
 * @param {string} name - Variable name.
 * @returns {string | undefined} The value, or `undefined` when unset or empty.
 */
function readVariable(environment, name) {
  const value = environment[name];
  return value === "" ? undefined : value;
}

/**
 * Decides whether the server's answer to an anonymous request means healthy.
 *
 * @param {number} status - HTTP status of the answer.
 * @param {NodeJS.ProcessEnv} environment - The server's environment.
 * @returns {boolean} True for 401, or for a 2xx status in unauthenticated mode.
 */
function isHealthyStatus(status, environment) {
  if (status === STATUS_UNAUTHORIZED) {
    return true;
  }
  const isOpen = readVariable(environment, "MCP_HTTP_ALLOW_UNAUTHENTICATED") === "true";
  return isOpen && status >= STATUS_SUCCESS_MIN && status <= STATUS_SUCCESS_MAX;
}

/**
 * Where the probe connects: loopback when the server listens on every interface.
 *
 * @param {NodeJS.ProcessEnv} environment - The server's environment.
 * @returns {string} The address to connect to.
 */
function connectAddress(environment) {
  const host = readVariable(environment, "MCP_HTTP_HOST");
  return host === undefined || WILDCARD_ADDRESSES.has(host) ? LOOPBACK_ADDRESS : host;
}

/**
 * The Host header to send: the first MCP_HTTP_ALLOWED_HOSTS entry, read as the server reads the
 * list (comma-separated, trimmed, empty entries dropped, case-insensitive), or a loopback name,
 * which the server always allows when no list is set.
 *
 * @param {NodeJS.ProcessEnv} environment - The server's environment.
 * @param {string} port - The port the server listens on.
 * @returns {string} The Host header value.
 */
function hostHeader(environment, port) {
  const allowedHosts = (readVariable(environment, "MCP_HTTP_ALLOWED_HOSTS") ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return allowedHosts[0] ?? `${LOOPBACK_ADDRESS}:${port}`;
}

/**
 * Sends the anonymous request.
 *
 * @param {NodeJS.ProcessEnv} environment - The server's environment.
 * @returns {Promise<{ status?: number, error?: string }>} The status, or the connection error code.
 */
function probe(environment) {
  const port = readVariable(environment, "MCP_HTTP_PORT") ?? DEFAULT_PORT;
  const headers = {
    host: hostHeader(environment, port),
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const options = { host: connectAddress(environment), port, path: "/mcp", method: "POST" };
  return new Promise((resolve) => {
    const outgoing = request({ ...options, headers, timeout: PROBE_TIMEOUT_MS }, (incoming) => {
      incoming.resume();
      resolve({ status: incoming.statusCode });
    });
    outgoing.on("timeout", () => outgoing.destroy(Object.assign(new Error(), { code: "TIMEOUT" })));
    outgoing.on("error", (error) => resolve({ error: error.code ?? "ERROR" }));
    outgoing.end(PING_REQUEST);
  });
}

const answer = await probe(process.env);
const isHealthy = answer.status !== undefined && isHealthyStatus(answer.status, process.env);
process.stdout.write(
  answer.status === undefined
    ? `POST /mcp failed: ${answer.error}\n`
    : `POST /mcp answered ${answer.status}\n`,
);
process.exitCode = isHealthy ? EXIT_HEALTHY : EXIT_UNHEALTHY;
