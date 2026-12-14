/**
 * Container integration tests for the live-event journal, through the real entry point over
 * Streamable HTTP at the observe tier, against the harness's `orca-ide serve`. The change each
 * test waits for is caused with the runner's own Orca CLI, outside the server, so the server's
 * audit log shows every call it made to Orca between two reads: none but its subscriptions.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitFor } from "../test-support/_shared/wait-for.js";
import {
  closeTerminal,
  launchChatStub,
  launchTerminalStub,
  type TerminalStub,
  waitForAgentRow,
} from "../test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../test-support/orca-cli.js";
import {
  auditText,
  connectHttpClient,
  type DataDirectory,
  freshDataDirectory,
  type HttpServer,
  randomBearerToken,
  type ServerConnection,
  serverVariables,
  startHttpServer,
} from "../test-support/server/server-process.js";

const TOOL = "orca_events_since";
const AGENTS_STATUS_URI = "orca://agents/status";
const HARNESS = HARNESS_ENVIRONMENT_NAME;
/** How long a change may take to reach the journal. */
const CHANGE_TIMEOUT_MS = 60_000;
/**
 * The shortest retry interval, so the chat status stream opens soon after the runtime installs
 * its chat host: before the first chat, Orca refuses the stream with reason `hostDisabled`.
 */
const RETRY_MS = "1000";

/** One event as the tool returns it. */
interface EventItem {
  sequence: number;
  target: string;
  stream: string;
  kind: string;
  tabs?: { terminal?: string; agent?: { state: string } }[];
  sessionId?: string;
  status?: string | null;
}

/** The tool's output. */
interface EventsOutput {
  events: EventItem[];
  cursor: string;
  more: boolean;
  gaps: unknown[];
  targets: { target: string; watched: boolean; streams: { stream: string; state: string }[] }[];
}

/** One audit record, as the fields these tests read. */
interface AuditLine {
  event: string;
  decision?: string;
  tool?: string;
  operation?: string;
  subscriptionId?: string;
  phase?: string;
  endedBy?: string;
  reads?: { target: string; operation: string; events: number }[];
}

/** Reads the journal through the tool; the call must succeed. */
async function eventsSince(client: Client, cursor?: string): Promise<EventsOutput> {
  const args = { targets: [HARNESS], ...(cursor === undefined ? {} : { cursor }) };
  const result = await client.callTool({ name: TOOL, arguments: args });
  expect(result.isError, JSON.stringify(result.content).slice(0, 400)).toBeFalsy();
  return result.structuredContent as unknown as EventsOutput;
}

/** The server's audit records, in order. */
function auditLines(dataPath: string): AuditLine[] {
  return auditText(dataPath)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine);
}

/** Whether an event shows a terminal agent in the terminal given. */
function showsTerminalAgent(event: EventItem, handle: string): boolean {
  return (event.tabs ?? []).some((tab) => tab.terminal === handle && tab.agent !== undefined);
}

/**
 * Reads the journal from a cursor until an event matches, following each answer's cursor, and
 * returns every event read on the way. Each read is a tool call that reads the journal only.
 */
async function readUntil(
  client: Client,
  start: string,
  isWanted: (event: EventItem) => boolean,
): Promise<{ events: EventItem[]; cursor: string }> {
  const events: EventItem[] = [];
  let cursor = start;
  await waitFor(
    async () => {
      const page = await eventsSince(client, cursor);
      events.push(...page.events);
      cursor = page.cursor;
      return events.some(isWanted) ? true : undefined;
    },
    {
      waitingFor: "the change to reach the journal",
      timeoutMs: CHANGE_TIMEOUT_MS,
      intervalMs: 500,
    },
  );
  return { events, cursor };
}

describe("live events over Streamable HTTP at the observe tier", () => {
  let data: DataDirectory;
  let http: HttpServer;
  let connection: ServerConnection;
  let stub: TerminalStub | undefined;
  let isStopped = false;

  /** Disconnects and stops the server, once. */
  async function stopServer(): Promise<void> {
    if (isStopped) {
      return;
    }
    isStopped = true;
    await connection?.close();
    await http?.stop();
  }

  beforeAll(async () => {
    assertInsideRunner();
    data = freshDataDirectory();
    const token = randomBearerToken();
    const variables = {
      ORCA_MCP_TIER: "observe",
      MCP_HTTP_BEARER_TOKEN: token,
      ORCA_MCP_EVENTS_RETRY_MS: RETRY_MS,
    };
    http = await startHttpServer(serverVariables(data.path, variables));
    connection = await connectHttpClient(http.url, token);
  });

  afterAll(async () => {
    await stopServer();
    data?.remove();
    if (stub !== undefined) await closeTerminal(stub.handle);
    await removeCreatedWorktrees();
  });

  it("delivers a change to orca_events_since and the live resource without polling Orca", async () => {
    const updates: string[] = [];
    connection.client.setNotificationHandler("notifications/resources/updated", (notification) => {
      updates.push(notification.params.uri);
    });
    await connection.client.listen({ resourceSubscriptions: [AGENTS_STATUS_URI] });

    const first = await eventsSince(connection.client);
    const recordsAfterFirst = auditLines(data.path).length;
    stub = await launchTerminalStub({ name: "live-events", prompt: "hello live events" });
    const handle = stub.handle;
    const { events } = await readUntil(connection.client, first.cursor, (event) =>
      showsTerminalAgent(event, handle),
    );
    const between = auditLines(data.path).slice(recordsAfterFirst);

    expect(first.events).toEqual([]);
    expect(first.targets).toEqual([expect.objectContaining({ target: HARNESS, watched: true })]);
    expect(events.some((event) => event.stream === "sessionTabs")).toBe(true);
    // Between the first read and the one that returned the change, the server only read its
    // journal: no call to Orca (an allowed decision, or an outcome) and no subscription opened.
    // A denied decision is the caller's read of a stream it may not read: nothing ran.
    const calls = between.filter(
      (line) =>
        line.event === "outcome" || (line.event === "decision" && line.decision !== "denied"),
    );
    const openings = between.filter(
      (line) => line.event === "subscription" && line.phase !== "ended",
    );
    expect(calls).toEqual([]);
    expect(openings).toEqual([]);
    expect(between.filter((line) => line.event === "stream_read").length).toBeGreaterThan(0);
    await waitFor(async () => (updates.includes(AGENTS_STATUS_URI) ? true : undefined), {
      waitingFor: "a resources/updated notification for orca://agents/status",
    });
    const status = await connection.client.readResource({ uri: AGENTS_STATUS_URI });
    const body = JSON.parse((status.contents[0] as { text: string }).text) as {
      agents: { agent: string }[];
    };
    expect(body.agents.map((agent) => agent.agent)).toContain(`t.${handle}`);
  });

  it("keeps the stream open across a CLI call on the same pairing", async () => {
    const first = await eventsSince(connection.client);
    const openings = () =>
      auditLines(data.path).filter(
        (line) => line.event === "subscription" && line.phase === "opening",
      );
    const openedBefore = openings().length;
    const worktrees = await connection.client.callTool({
      name: "orca_worktree_list",
      arguments: { target: HARNESS },
    });
    const handle = (stub as TerminalStub).handle;

    await closeTerminal(handle);
    stub = undefined;
    const { events } = await readUntil(
      connection.client,
      first.cursor,
      (event) => event.stream === "sessionTabs" && !showsTerminalAgent(event, handle),
    );

    expect(worktrees.isError).toBeFalsy();
    expect(events.length).toBeGreaterThan(0);
    expect(openings().length).toBe(openedBefore);
    const tabs = (await eventsSince(connection.client)).targets[0]?.streams.find(
      (stream) => stream.stream === "sessionTabs",
    );
    expect(tabs?.state).toBe("live");
  });

  it("delivers a chat's status from the status stream", async () => {
    const first = await eventsSince(connection.client);

    const chat = await launchChatStub({ name: "live-events-chat", prompt: "hello live chat" });
    await waitForAgentRow(chat.sessionId, "done");
    const { events } = await readUntil(
      connection.client,
      first.cursor,
      (event) => event.sessionId === chat.sessionId && event.status === "idle",
    );
    const status = await connection.client.readResource({ uri: AGENTS_STATUS_URI });

    expect(events.some((event) => event.stream === "agentStatus" && event.kind === "status")).toBe(
      true,
    );
    expect((status.contents[0] as { text: string }).text).toContain(`"s.${chat.sessionId}"`);
  });

  it("records each subscription's opening, and its end when the server shuts down", async () => {
    const opened = auditLines(data.path).filter(
      (line) => line.event === "subscription" && line.phase === "opening",
    );
    const endedBefore = new Set(
      auditLines(data.path)
        .filter((line) => line.event === "subscription" && line.phase === "ended")
        .map((line) => line.subscriptionId),
    );

    await stopServer();
    const ended = auditLines(data.path).filter(
      (line) => line.event === "subscription" && line.phase === "ended",
    );
    const endedAtShutdown = ended.filter((line) => !endedBefore.has(line.subscriptionId));

    expect(opened.length).toBeGreaterThan(0);
    expect(new Set(ended.map((line) => line.subscriptionId))).toEqual(
      new Set(opened.map((line) => line.subscriptionId)),
    );
    expect(endedAtShutdown.length).toBeGreaterThan(0);
    expect(endedAtShutdown.every((line) => line.endedBy === "closed")).toBe(true);
    expect(auditText(data.path)).not.toContain("hello live events");
  });
});
