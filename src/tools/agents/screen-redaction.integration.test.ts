/**
 * Container integration test: a fake pairing link printed on a real Orca screen, which wraps it
 * over several rows, read over HTTP at the observe tier through orca_agent_read (screen and
 * conversation) and orca_run_read (`cli:terminal read --screen`). Every row the link touches must
 * be removed, and no 12 characters of the code may reach the client, the audit log or the server's
 * log. The link is fake and pairs with nothing; nothing here runs `orca pair`. The harness's own
 * CLI client redacts what it reads too, so the test judges only what the server returns.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import { resultOf } from "../../test-support/agents/harness-client.js";
import {
  closeTerminal,
  launchTerminalStub,
  STUB_DIRECTIVES,
  type TerminalStub,
  waitForProgramStatus,
} from "../../test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
} from "../../test-support/redaction/fake-offers.js";
import {
  auditRecordsAfter,
  auditText,
  connectHttpClient,
  type DataDirectory,
  freshDataDirectory,
  type HttpServer,
  randomBearerToken,
  type ServerConnection,
  serverVariables,
  startHttpServer,
} from "../../test-support/server/server-process.js";

const FAKE = FAKE_OFFERS[0];
const CODE = fakePairingCode(FAKE);
/** Printed before the link, on the link's first row. */
const BEFORE_LINK = "Pair with:";
/** Printed after the link, on its last row. */
const AFTER_LINK = "to pair";
const REDACTED = "[redacted]";

/** Whether the stub has printed the link yet, as the harness's own (redacting) client reads it. */
async function screenShowsLink(handle: string): Promise<boolean> {
  const read = await resultOf<{ terminal: { tail: string[] } }>([
    "terminal",
    "read",
    `--terminal=${handle}`,
    "--screen",
  ]);
  return read.terminal.tail.some((row) => row.includes(BEFORE_LINK));
}

/** A tool's result, which must not be an error. */
async function callForResult(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).toBeFalsy();
  return result;
}

/**
 * Checks the rows the link was printed on: the first ends with the marker, every row between is
 * the marker alone, and the last starts with it, so the wrapped link went from every row.
 */
function expectLinkRemovedFromEveryRow(lines: readonly string[]): void {
  const first = lines.findIndex((line) => line.includes(BEFORE_LINK));
  const last = lines.findIndex((line, index) => index > first && line.includes(AFTER_LINK));
  expect(first).toBeGreaterThanOrEqual(0);
  expect(last - first).toBeGreaterThanOrEqual(2);
  expect(lines[first]).toBe(`${BEFORE_LINK} ${REDACTED}`);
  expect(lines.slice(first + 1, last).every((line) => line === REDACTED)).toBe(true);
  expect(lines[last]).toBe(`${REDACTED} ${AFTER_LINK}`);
}

describe("a fake pairing link wrapped on a real screen", () => {
  const token = randomBearerToken();
  let stub: TerminalStub;
  let data: DataDirectory;
  let http: HttpServer;
  let connection: ServerConnection;

  beforeAll(async () => {
    assertInsideRunner();
    const prompt = `${STUB_DIRECTIVES.show} ${BEFORE_LINK} ${fakePairingLink(FAKE)} ${AFTER_LINK}`;
    stub = await launchTerminalStub({ name: "redact-screen", prompt });
    await waitForProgramStatus(stub.handle, "idle");
    await waitFor(async () => ((await screenShowsLink(stub.handle)) ? true : undefined), {
      waitingFor: "the fake link to show on the stub's screen",
    });
    data = freshDataDirectory();
    const variables = { MCP_HTTP_BEARER_TOKEN: token, ORCA_MCP_TIER: "observe" };
    http = await startHttpServer(serverVariables(data.path, variables));
    connection = await connectHttpClient(http.url, token);
  });

  afterAll(async () => {
    await connection?.close();
    await http?.stop();
    data?.remove();
    if (stub !== undefined) await closeTerminal(stub.handle);
    await removeCreatedWorktrees();
  });

  it("removes the link from every row of orca_agent_read's screen", async () => {
    const result = await callForResult(connection.client, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stub.orcaSessionId}`,
      mode: "screen",
    });

    const output = result.structuredContent as { screen: { untrusted: { lines: string[] } } };
    expectLinkRemovedFromEveryRow(output.screen.untrusted.lines);
    expect(findKeptPiece([JSON.stringify(result)], CODE) === undefined).toBe(true);
  });

  it("leaves no piece of the code in orca_agent_read's conversation", async () => {
    const result = await callForResult(connection.client, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stub.orcaSessionId}`,
    });

    expect(JSON.stringify(result)).toContain(REDACTED);
    expect(findKeptPiece([JSON.stringify(result)], CODE) === undefined).toBe(true);
  });

  it("removes the link from every row of orca_run_read's terminal read", async () => {
    const result = await callForResult(connection.client, "orca_run_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: "cli:terminal read",
      flags: { terminal: stub.handle, screen: true },
    });

    const output = result.structuredContent as { untrusted: { terminal: { tail: string[] } } };
    expectLinkRemovedFromEveryRow(output.untrusted.terminal.tail);
    expect(findKeptPiece([JSON.stringify(result)], CODE) === undefined).toBe(true);
  });

  it("leaves no piece of the code in the audit log or the server's log", async () => {
    await auditRecordsAfter(data.path, "orca_run_read", 1);

    expect(findKeptPiece([auditText(data.path), http.logText()], CODE) === undefined).toBe(true);
  });
});
