/**
 * Container integration tests for `orca_execute`, through the real entry point (run from source,
 * so the sandbox worker starts from source too) and a real MCP client against the harness server.
 * A script lists the targets, searches the catalog, describes what it found and runs that read on
 * every target; over stdio the runner's own `local` has no Orca, so its call fails while the
 * harness answers. A `write` is refused at `observe`, and every call the script makes leaves its
 * own audit decision under `orca_execute` with the sandbox as its origin. No secret appears in a
 * result or the audit log.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  connectHttpClient,
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type HttpServer,
  randomBearerToken,
  type ServerConnection,
  serverVariables,
  settledAuditText,
  startHttpServer,
} from "../../test-support/server/server-process.js";
import type { ExecuteOutput } from "./execute-schema.js";

/** What the audit log must never hold. */
const AUDIT_SECRET_SHAPES = /orca:\/\/|pairing-code|pairingCode/;
/** What a result must never hold: a pairing link or a pairing code under its key. */
const ANSWER_SECRET_SHAPES = /orca:\/\/|pairingCode/;

/**
 * Lists the targets, finds and describes a read, runs it on every target and reports, per target,
 * whether it answered and how many worktrees it listed.
 */
const FAN_OUT_SCRIPT = `
  const targets = await orca.targets();
  const [found] = await orca.search("list worktrees", { limit: 1 });
  const described = await orca.describe(found.operation);
  console.log("running " + described.address + " on " + targets.length + " targets");
  const answers = await Promise.all(targets.map(async (target) => {
    try {
      const answer = await orca.run(target.name, described.address);
      return { target: target.name, worktrees: answer.worktrees.length };
    } catch (error) {
      return { target: target.name, error: error.code };
    }
  }));
  return { operation: described.address, operationClass: described.operationClass, answers };`;

/** One audit line, as far as these tests read it. */
interface AuditLine {
  readonly event?: string;
  readonly tool?: string;
  readonly origin?: string;
  readonly target?: string;
  readonly operation?: string;
  readonly class?: string | null;
  readonly decision?: string;
  readonly reason?: string;
}

/** Runs one script and returns the tool's output and the result's text. */
async function execute(
  client: Client,
  script: string,
): Promise<{ output: ExecuteOutput; text: string }> {
  const result = await client.callTool({ name: "orca_execute", arguments: { script } });
  const text = JSON.stringify(result.content);
  expect(result.isError, text.slice(0, 400)).toBeFalsy();
  return { output: result.structuredContent as ExecuteOutput, text };
}

/** The audit lines `orca_execute` wrote, once every allowed call's outcome is among them. */
async function executeAuditLines(dataDirectory: string): Promise<AuditLine[]> {
  return (await settledAuditText(dataDirectory))
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine)
    .filter((line) => line.tool === "orca_execute");
}

/**
 * Expects no secret in the audit log or the results, nor any of the given secrets: the audit log
 * once every allowed call's outcome is in it.
 */
async function expectNoSecret(
  dataDirectory: string,
  texts: readonly string[],
  secrets: string[],
): Promise<void> {
  const audit = await settledAuditText(dataDirectory);
  // Booleans only: a failed string assertion would print the text, secrets and all.
  expect(AUDIT_SECRET_SHAPES.test(audit)).toBe(false);
  expect(texts.some((text) => ANSWER_SECRET_SHAPES.test(text))).toBe(false);
  expect([audit, ...texts].some((text) => secrets.some((secret) => text.includes(secret)))).toBe(
    false,
  );
}

beforeAll(() => assertInsideRunner());

describe("orca_execute over stdio at the observe tier", () => {
  const texts: string[] = [];
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "observe" }));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("lists the targets, searches, describes and runs a read on each one", async () => {
    const { output, text } = await execute(server.client, FAN_OUT_SCRIPT);
    texts.push(text);

    expect(output.status).toBe("completed");
    expect(output.untrusted.result).toEqual({
      operation: "cli:worktree list",
      operationClass: "read",
      answers: [
        { target: "local", error: expect.any(String) },
        { target: HARNESS_ENVIRONMENT_NAME, worktrees: expect.any(Number) },
      ],
    });
    expect(output.untrusted.output).toEqual(["running cli:worktree list on 2 targets"]);
    expect(output.calls.map((call) => [call.function, call.status])).toEqual([
      ["targets", "succeeded"],
      ["search", "succeeded"],
      ["describe", "succeeded"],
      ["run", "failed"],
      ["run", "succeeded"],
    ]);
    expect(output.calls[4]).toMatchObject({
      target: HARNESS_ENVIRONMENT_NAME,
      operation: "cli:worktree list",
      operationClass: "read",
      decision: "allowed",
    });
  });

  it("refuses a write for the tier, and the script carries on", async () => {
    const script = `
      try {
        await orca.run("${HARNESS_ENVIRONMENT_NAME}", "cli:worktree set", { flags: { worktree: "id:none", comment: "x" } });
        return "ran";
      } catch (error) { return error.code; }`;

    const { output, text } = await execute(server.client, script);
    texts.push(text);

    expect(output.untrusted.result).toBe("policy_denied");
    expect(output.calls).toEqual([
      expect.objectContaining({ status: "refused", operationClass: "write", reason: "tier" }),
    ]);
  });

  it("writes one decision per call under orca_execute, from the sandbox, and no secret", async () => {
    const lines = await executeAuditLines(data.path);
    const decisions = lines.filter((line) => line.event === "decision");

    // The two runs went out at once, so their decisions may be in either order.
    const seen = decisions.map((line) => `${line.target} ${line.operation} ${line.decision}`);
    expect(seen.sort()).toEqual(
      [
        "local cli:worktree list allowed",
        `${HARNESS_ENVIRONMENT_NAME} cli:worktree list allowed`,
        `${HARNESS_ENVIRONMENT_NAME} cli:worktree set denied`,
      ].sort(),
    );
    expect(lines.every((line) => line.origin === "sandbox")).toBe(true);
    await expectNoSecret(data.path, texts, []);
  });
});

describe("orca_execute over HTTP with a bearer token", () => {
  const token = randomBearerToken();
  let data: DataDirectory;
  let http: HttpServer;
  let connection: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    http = await startHttpServer(serverVariables(data.path, { MCP_HTTP_BEARER_TOKEN: token }));
    connection = await connectHttpClient(http.url, token);
  });

  afterAll(async () => {
    await connection.close();
    await http.stop();
    data.remove();
  });

  it("runs the same script on the harness, the only target over HTTP", async () => {
    const { output, text } = await execute(connection.client, FAN_OUT_SCRIPT);

    expect(output.untrusted.result).toEqual({
      operation: "cli:worktree list",
      operationClass: "read",
      answers: [{ target: HARNESS_ENVIRONMENT_NAME, worktrees: expect.any(Number) }],
    });
    await expectNoSecret(data.path, [text], [token]);
  });

  it("refuses a self command over HTTP at the full tier", async () => {
    const script = `
      try { await orca.run("${HARNESS_ENVIRONMENT_NAME}", "cli:agent hooks status"); return "ran"; }
      catch (error) { return error.code; }`;

    const { output } = await execute(connection.client, script);

    expect(output.untrusted.result).toBe("policy_denied");
    expect(output.calls[0]).toMatchObject({ operationClass: "self", reason: "self_over_http" });
  });
});
