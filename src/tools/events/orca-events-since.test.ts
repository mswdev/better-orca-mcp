import { afterEach, describe, expect, it } from "vitest";
import { createLocalTarget } from "../../fleet/target.js";
import { AUDIT_UNAVAILABLE_MESSAGE } from "../../policy/gate.js";
import { ONE_LINE_BREAKS } from "../../test-support/_shared/line-breaks.js";
import {
  NOTIFICATION_TERMINAL_DONE,
  SESSION_SUMMARY,
  TABS_TERMINAL_AGENT,
} from "../../test-support/events/stream-fixtures.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import {
  buildJournalWorld,
  everyStreamReadLookup,
  type JournalWorldOptions,
  STREAM_METHODS,
} from "../../test-support/gate/stream-fakes.js";
import {
  connectToolClient,
  errorOf,
  type ToolClient,
} from "../../test-support/gate/tool-client.js";
import {
  NO_JOURNAL_MESSAGE,
  NO_PAIRED_TARGET_MESSAGE,
  ORCA_EVENTS_SINCE_TOOL,
  ORCA_EVENTS_SINCE_TOOL_NAME,
} from "./orca-events-since.js";

const ALPHA = pairedTarget("alpha");
const BETA = pairedTarget("beta");
const LOCAL = createLocalTarget();
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** A client of the tool over a journal on the real gate, with every stream classed `read`. */
async function connect(
  options: {
    registry?: FakeTargetRegistry;
    variables?: Record<string, string>;
    hasJournal?: boolean;
  } & JournalWorldOptions = {},
) {
  const world = buildJournalWorld({ lookup: everyStreamReadLookup(), ...options });
  const connection = await connectToolClient({
    tools: [ORCA_EVENTS_SINCE_TOOL],
    gate: world.gate,
    targets: options.registry ?? new FakeTargetRegistry([LOCAL, ALPHA, BETA]),
    mode: "http",
    tier: "observe",
    ...(options.variables === undefined ? {} : { variables: options.variables }),
    ...(options.hasJournal === false ? {} : { journal: world.journal }),
  });
  opened.push(connection);
  const call = (args: Record<string, unknown>) =>
    connection.client.callTool({ name: ORCA_EVENTS_SINCE_TOOL_NAME, arguments: args });
  return { ...world, call };
}

/** The ids an event keeps under `untrusted`: written by Orca or a person, not by an agent. */
const UNTRUSTED_ID_KEYS: ReadonlySet<string> = new Set([
  "notificationId",
  "paneKey",
  "tabId",
  "workspaceId",
  "worktreeId",
]);

/** Every string under an `untrusted` key, at any depth, by its key. */
function untrustedTextsOf(value: unknown, isUntrusted = false): [string, string][] {
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([key, inner]) =>
    isUntrusted && typeof inner === "string"
      ? [[key, inner] as [string, string]]
      : untrustedTextsOf(inner, isUntrusted || key === "untrusted"),
  );
}

/** The structured output of a successful call. */
function outputOf(result: { structuredContent?: unknown; isError?: unknown }) {
  expect(result.isError).toBeFalsy();
  return result.structuredContent as {
    events: Record<string, unknown>[];
    cursor: string;
    more: boolean;
    gaps: Record<string, unknown>[];
    omittedCount?: number;
    targets: Record<string, unknown>[];
  };
}

describe("orca_events_since", () => {
  it("starts watching every paired target on the first call, and lists local as unavailable", async () => {
    const { call, backend } = await connect();

    const first = outputOf(await call({}));

    expect(first.events).toEqual([]);
    expect(first.cursor).toEqual(expect.any(String));
    expect(first.targets.map((target) => [target.target, target.watched])).toEqual([
      ["local", false],
      ["alpha", true],
      ["beta", true],
    ]);
    expect(first.targets[0]).toMatchObject({ error: { code: "unavailable" } });
    expect(new Set(backend.streams.map((stream) => stream.request.target.name))).toEqual(
      new Set(["alpha", "beta"]),
    );
  });

  it("returns what arrived since the cursor, with no call to Orca", async () => {
    const { call, backend } = await connect();
    const first = outputOf(await call({ targets: ["alpha"] }));
    const callsAfterWatching = backend.orcaCallCount;

    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    const second = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

    expect(second.events).toEqual([
      expect.objectContaining({ target: "alpha", stream: "notifications", kind: "notification" }),
    ]);
    expect(backend.orcaCallCount).toBe(callsAfterWatching);
  });

  it.each(ONE_LINE_BREAKS)(
    "keeps every event's text on one line: %s in each field is U+FFFD",
    async (_name, lineBreak) => {
      const { call, backend } = await connect();
      const first = outputOf(await call({ targets: ["alpha"] }));
      const [tab] = TABS_TERMINAL_AGENT.tabs;
      const agentStatus = {
        ...tab?.agentStatus,
        prompt: `p${lineBreak}q`,
        lastAssistantMessage: `a${lineBreak}b`,
      };
      const session = {
        ...SESSION_SUMMARY,
        latestPrompt: `p${lineBreak}q`,
        lastAssistantMessage: `a${lineBreak}b`,
      };

      backend.stream("alpha", STREAM_METHODS.notifications).emit({
        type: "data",
        data: { ...NOTIFICATION_TERMINAL_DONE, title: `t${lineBreak}u`, body: `a${lineBreak}b` },
      });
      backend.stream("alpha", STREAM_METHODS.sessionTabs).emit({
        type: "data",
        data: { ...TABS_TERMINAL_AGENT, tabs: [{ ...tab, title: `t${lineBreak}u`, agentStatus }] },
      });
      backend.stream("alpha", STREAM_METHODS.agentStatus).emit({
        type: "data",
        data: { type: "status", session: { ...session, conversationName: `t${lineBreak}u` } },
      });
      const second = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

      const texts = untrustedTextsOf(second.events).filter(([key]) => !UNTRUSTED_ID_KEYS.has(key));
      expect(texts.map(([key]) => key).sort()).toEqual(
        [
          "body",
          "conversationName",
          "lastAssistantMessage",
          "lastAssistantMessage",
          "latestPrompt",
          "prompt",
          "title",
          "title",
        ].sort(),
      );
      expect(texts.every(([, text]) => /^.\uFFFD.$/u.test(text))).toBe(true);
    },
  );

  it.each(ONE_LINE_BREAKS)(
    "leaves out an id that holds %s, keeping its event",
    async (_name, lineBreak) => {
      const { call, backend } = await connect();
      const first = outputOf(await call({ targets: ["alpha"] }));

      backend.stream("alpha", STREAM_METHODS.notifications).emit({
        type: "data",
        data: { ...NOTIFICATION_TERMINAL_DONE, notificationId: `n${lineBreak}1` },
      });
      const second = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

      expect(second.events).toEqual([expect.objectContaining({ kind: "notification" })]);
      expect(second.events[0]?.untrusted).not.toHaveProperty("notificationId");
    },
  );

  it("returns at most the limit, and says more remain", async () => {
    const { call, backend } = await connect();
    const first = outputOf(await call({ targets: ["alpha"] }));
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);
    stream.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    stream.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });

    const page = outputOf(await call({ targets: ["alpha"], cursor: first.cursor, limit: 1 }));
    const rest = outputOf(await call({ targets: ["alpha"], cursor: page.cursor }));

    expect(page.events).toHaveLength(1);
    expect(page.more).toBe(true);
    expect(rest.events).toHaveLength(1);
    expect(rest.more).toBe(false);
  });

  it("fits the result within the output limit", async () => {
    const { call, backend } = await connect({ variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "4096" } });
    const first = outputOf(await call({ targets: ["alpha"] }));
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);
    for (let index = 0; index < 10; index += 1) {
      stream.emit({ type: "data", data: { ...NOTIFICATION_TERMINAL_DONE, body: "b".repeat(300) } });
    }

    const page = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

    expect(page.events.length).toBeGreaterThan(0);
    expect(page.events.length).toBeLessThan(10);
    expect(page.more).toBe(true);
  });

  it("says why events may be missing, in a sentence", async () => {
    const { call, backend } = await connect();
    const first = outputOf(await call({ targets: ["alpha"] }));
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);
    stream.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });

    stream.emit({ type: "end" });
    const second = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

    expect(second.gaps).toEqual([
      expect.objectContaining({
        target: "alpha",
        stream: "notifications",
        reason: "ended",
        message: expect.stringContaining("ended"),
      }),
    ]);
  });

  it("answers a read the audit log cannot record with the call's error and nothing else", async () => {
    const { call, backend, audit } = await connect();
    const first = outputOf(await call({ targets: ["alpha"] }));
    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    audit.isBroken = true;

    const refused = await call({ targets: ["alpha"], cursor: first.cursor });
    audit.isBroken = false;
    const later = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toBeUndefined();
    expect(errorOf(refused)).toEqual({
      code: "internal",
      message: AUDIT_UNAVAILABLE_MESSAGE,
      retryable: false,
    });
    expect(later.events).toEqual([expect.objectContaining({ kind: "notification" })]);
  });

  it("refuses a forged cursor as an argument error", async () => {
    const { call } = await connect();

    const result = await call({ targets: ["alpha"], cursor: "forged" });

    expect(result.isError).toBe(true);
    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("refuses a target the client may not use, naming only the ones it may", async () => {
    const { call } = await connect();

    const result = await call({ targets: ["alpha", "gamma"] });

    expect(errorOf(result)).toMatchObject({ code: "unknown_target" });
    expect(JSON.stringify(result)).not.toContain("gamma");
  });

  it("answers not supported for local alone", async () => {
    const { call, backend } = await connect();

    const result = await call({ targets: ["local"] });

    expect(errorOf(result)).toEqual({
      code: "not_supported",
      message: NO_PAIRED_TARGET_MESSAGE,
      retryable: false,
    });
    expect(backend.orcaCallCount).toBe(0);
  });

  it("answers not supported when no paired target is set up", async () => {
    const { call } = await connect({ registry: new FakeTargetRegistry([LOCAL]) });

    expect(errorOf(await call({}))).toMatchObject({ code: "not_supported" });
  });

  it("answers not supported on a server that keeps no journal", async () => {
    const { call } = await connect({ hasJournal: false });

    expect(errorOf(await call({}))).toEqual({
      code: "not_supported",
      message: NO_JOURNAL_MESSAGE,
      retryable: false,
    });
  });

  it("reads each named target once", async () => {
    const { call } = await connect();

    const first = outputOf(await call({ targets: ["alpha", "alpha"] }));

    expect(first.targets.map((target) => target.target)).toEqual(["alpha"]);
  });

  it("reports how many events were skipped for being too large alone", async () => {
    const { call, backend } = await connect({ variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "3072" } });
    const first = outputOf(await call({ targets: ["alpha"] }));
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);

    stream.emit({
      type: "data",
      data: { ...NOTIFICATION_TERMINAL_DONE, body: "b".repeat(500), title: "t".repeat(500) },
    });
    stream.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    const second = outputOf(await call({ targets: ["alpha"], cursor: first.cursor }));

    expect(second.omittedCount).toBe(1);
    expect(second.events).toHaveLength(1);
  });
});
