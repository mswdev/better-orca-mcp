// Runs inside a container of the image under test (piped to `node --input-type=module -`): drives
// /app/healthcheck.mjs against a throwaway local HTTP server that answers fixed statuses, and
// checks every decision the probe makes. Prints one line per case; exits 1 if any case fails.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";

const HEALTHCHECK_PATH = "/app/healthcheck.mjs";
/** The server's default port; nothing else listens inside this one-off container. */
const FAKE_SERVER_PORT = 3000;
const EXIT_FAILED = 1;
const STATUS_UNAUTHORIZED = 401;

const CASES = [
  { name: "nothing listening is unhealthy", answer: undefined, open: false, healthy: false },
  { name: "a locked server answering 401 is healthy", answer: 401, open: false, healthy: true },
  { name: "a locked server answering 200 is unhealthy", answer: 200, open: false, healthy: false },
  { name: "a locked server answering 403 is unhealthy", answer: 403, open: false, healthy: false },
  { name: "an open server answering 200 is healthy", answer: 200, open: true, healthy: true },
  { name: "an open server answering 401 is healthy", answer: 401, open: true, healthy: true },
  { name: "an open server answering 403 is unhealthy", answer: 403, open: true, healthy: false },
  { name: "an open server answering 405 is unhealthy", answer: 405, open: true, healthy: false },
  { name: "an open server answering 500 is unhealthy", answer: 500, open: true, healthy: false },
  {
    name: "empty MCP_HTTP_HOST and MCP_HTTP_PORT count as unset",
    answer: 401,
    open: false,
    healthy: true,
    variables: { MCP_HTTP_HOST: "", MCP_HTTP_PORT: "" },
  },
];

const fake = { status: 0, lastRequest: undefined };
const server = createServer((request, response) => {
  fake.lastRequest = request;
  request.resume();
  response.writeHead(fake.status).end();
});

/**
 * Runs the probe with a server environment and resolves with its exit code.
 *
 * @param {Record<string, string>} variables - Server variables on top of the defaults.
 * @returns {Promise<number>} The probe's exit code.
 */
function runProbe(variables) {
  const environment = { MCP_HTTP_HOST: "0.0.0.0", MCP_HTTP_PORT: String(FAKE_SERVER_PORT) };
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [HEALTHCHECK_PATH],
      { env: { ...environment, ...variables } },
      (error) => resolve(error === null ? 0 : (error.code ?? EXIT_FAILED)),
    );
  });
}

/**
 * Runs one case and reports whether the probe decided as expected.
 *
 * @param {(typeof CASES)[number]} testCase - The case.
 * @returns {Promise<boolean>} True when the probe's verdict matched.
 */
async function runCase(testCase) {
  if (testCase.answer !== undefined && !server.listening) {
    server.listen(FAKE_SERVER_PORT, "127.0.0.1");
    await once(server, "listening");
  }
  fake.status = testCase.answer ?? 0;
  const variables = {
    MCP_HTTP_ALLOW_UNAUTHENTICATED: testCase.open ? "true" : "false",
    ...testCase.variables,
  };
  const isHealthy = (await runProbe(variables)) === 0;
  const passed = isHealthy === testCase.healthy;
  process.stdout.write(`${passed ? "ok" : "FAIL"} ${testCase.name}\n`);
  return passed;
}

/**
 * Checks the request itself: POST /mcp, no credential, and the expected Host header. The server
 * answers only Host names on its allow-list (403 otherwise), so the probe sends the first
 * configured name, or a loopback name when no list is configured.
 *
 * @param {Record<string, string>} variables - Server variables for this case.
 * @param {string} expectedHost - The Host header the probe must send.
 * @returns {Promise<boolean>} True when the request was as expected.
 */
async function runRequestShapeCase(variables, expectedHost) {
  fake.status = STATUS_UNAUTHORIZED;
  await runProbe(variables);
  const request = fake.lastRequest;
  const passed =
    request?.method === "POST" &&
    request.url === "/mcp" &&
    request.headers.host === expectedHost &&
    request.headers.authorization === undefined;
  process.stdout.write(
    `${passed ? "ok" : "FAIL"} sends POST /mcp with no credential and Host ${expectedHost}\n`,
  );
  return passed;
}

const results = [];
for (const testCase of CASES) {
  results.push(await runCase(testCase));
}
const listedHosts = { MCP_HTTP_ALLOWED_HOSTS: " , Orca.Example.com , localhost" };
results.push(await runRequestShapeCase(listedHosts, "orca.example.com"));
const loopbackHost = `127.0.0.1:${FAKE_SERVER_PORT}`;
results.push(await runRequestShapeCase({}, loopbackHost));
results.push(await runRequestShapeCase({ MCP_HTTP_ALLOWED_HOSTS: " , " }, loopbackHost));
server.close();
process.exitCode = results.every(Boolean) ? 0 : EXIT_FAILED;
