import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalTarget } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { AUDIT_UNAVAILABLE_MESSAGE, type PolicyGate } from "../../policy/gate.js";
import {
  DISMISS_CHAT_NOTIFICATION,
  NOTIFICATION_CHAT_FINISHED,
  NOTIFICATION_TERMINAL_DONE,
  STATUS_OPENING,
  TABS_TERMINAL_AGENT,
  TERMINAL_HANDLE,
} from "../../test-support/events/stream-fixtures.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  hasUntrustedKey,
  listedDescription,
  type ResourceClient,
  readJsonResource,
} from "../../test-support/gate/resource-client.js";
import {
  buildJournalWorld,
  everyStreamReadLookup,
  type JournalWorldOptions,
  STREAM_METHODS,
} from "../../test-support/gate/stream-fakes.js";
import { NO_JOURNAL_MESSAGE, NO_PAIRED_TARGET_MESSAGE, readRecorded } from "./live-reads.js";
import { startLiveResourceUpdates } from "./live-resource-updates.js";
import {
  ORCA_AGENTS_STATUS_RESOURCE,
  ORCA_AGENTS_STATUS_RESOURCE_URI,
} from "./orca-agents-status-resource.js";
import {
  ORCA_NOTIFICATIONS_RESOURCE,
  ORCA_NOTIFICATIONS_RESOURCE_URI,
} from "./orca-notifications-resource.js";

const ALPHA = pairedTarget("alpha");
const BETA = pairedTarget("beta");
const LOCAL = createLocalTarget();
const opened: ResourceClient[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** What a test server is built from. */
interface LiveSetup extends JournalWorldOptions {
  readonly registry?: TargetRegistry;
  readonly hasJournal?: boolean;
  readonly variables?: Record<string, string>;
  readonly pinnedVersion?: string;
}

/** A client of both live resources over a journal on the real gate. */
async function connect(setup: LiveSetup = {}) {
  const world = buildJournalWorld({ lookup: everyStreamReadLookup(), ...setup });
  const connection = await connectResourceClient({
    resources: [ORCA_AGENTS_STATUS_RESOURCE, ORCA_NOTIFICATIONS_RESOURCE],
    gate: world.gate,
    targets: setup.registry ?? new FakeTargetRegistry([LOCAL, ALPHA]),
    tier: "observe",
    ...(setup.variables === undefined ? {} : { variables: setup.variables }),
    ...(setup.pinnedVersion === undefined ? {} : { pinnedVersion: setup.pinnedVersion }),
    ...(setup.hasJournal === false ? {} : { journal: world.journal }),
  });
  opened.push(connection);
  const read = async (uri: string) => (await readJsonResource(connection.client, uri)).body;
  return { ...world, connection, read };
}

describe("live resources: listing", () => {
  it("are listed while a paired target exists", async () => {
    const { connection } = await connect();

    const { resources } = await connection.client.listResources();

    expect(resources.map((resource) => resource.uri)).toEqual([
      ORCA_AGENTS_STATUS_RESOURCE_URI,
      ORCA_NOTIFICATIONS_RESOURCE_URI,
    ]);
  });

  it("are not listed without a paired target, without a journal, or when targets cannot be listed", async () => {
    const localOnly = await connect({ registry: new FakeTargetRegistry([LOCAL]) });
    const noJournal = await connect({ hasJournal: false });
    const failing = await connect({ registry: new FakeTargetRegistry([], new Error("down")) });

    for (const { connection } of [localOnly, noJournal, failing]) {
      expect((await connection.client.listResources()).resources).toEqual([]);
    }
  });

  it("end their descriptions with the untrusted-content note, as their bodies hold a target's text", async () => {
    const { read, backend, connection } = await connect();
    const uris = [ORCA_AGENTS_STATUS_RESOURCE_URI, ORCA_NOTIFICATIONS_RESOURCE_URI];
    await Promise.all(uris.map(read));

    backend
      .stream("alpha", STREAM_METHODS.sessionTabs)
      .emit({ type: "data", data: TABS_TERMINAL_AGENT });
    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    const bodies = await Promise.all(uris.map(read));
    const descriptions = await Promise.all(
      uris.map((uri) => listedDescription(connection.client, uri)),
    );

    expect(bodies.map(hasUntrustedKey)).toEqual([true, true]);
    expect(descriptions.map((text) => text?.endsWith(UNTRUSTED_CONTENT_NOTE))).toEqual([
      true,
      true,
    ]);
  });
});

describe("orca://agents/status", () => {
  it("starts watching on the first read, then shows every agent's latest status", async () => {
    const { read, backend } = await connect();
    const first = await read(ORCA_AGENTS_STATUS_RESOURCE_URI);

    backend
      .stream("alpha", STREAM_METHODS.agentStatus)
      .emit({ type: "data", data: STATUS_OPENING });
    backend
      .stream("alpha", STREAM_METHODS.sessionTabs)
      .emit({ type: "data", data: TABS_TERMINAL_AGENT });
    const second = await read(ORCA_AGENTS_STATUS_RESOURCE_URI);

    expect(first).toMatchObject({ agents: [] });
    expect((second.agents as { agent: string }[]).map((agent) => agent.agent)).toEqual([
      expect.stringMatching(/^s\./),
      `t.${TERMINAL_HANDLE}`,
    ]);
    expect(second.targets).toEqual([
      expect.objectContaining({
        target: "local",
        error: expect.objectContaining({ code: "unavailable" }),
      }),
      expect.objectContaining({ target: "alpha", watched: true }),
    ]);
  });

  it("shows a caller nothing from a target the gate refuses it", async () => {
    const { read, backend } = await connect({
      registry: new FakeTargetRegistry([ALPHA, BETA]),
      wrapGate: refusingTarget("beta"),
    });
    await read(ORCA_AGENTS_STATUS_RESOURCE_URI);

    const body = await read(ORCA_AGENTS_STATUS_RESOURCE_URI);

    expect(JSON.stringify(body)).not.toContain("beta");
    expect(backend.streams.some((stream) => stream.request.target.name === "beta")).toBe(false);
  });

  it("keeps the newest agents within the output limit, counting the rest", async () => {
    const { read, backend } = await connect({ variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "2048" } });
    await read(ORCA_AGENTS_STATUS_RESOURCE_URI);
    const [tab] = TABS_TERMINAL_AGENT.tabs;
    const tabs = Array.from({ length: 10 }, (_, index) => ({
      ...tab,
      agentStatus: { ...tab?.agentStatus, terminalHandle: `term_${index}` },
    }));

    backend
      .stream("alpha", STREAM_METHODS.sessionTabs)
      .emit({ type: "data", data: { ...TABS_TERMINAL_AGENT, tabs } });
    const body = await read(ORCA_AGENTS_STATUS_RESOURCE_URI);

    expect((body.agents as unknown[]).length).toBeLessThan(10);
    expect(body.omittedCount).toBe(10 - (body.agents as unknown[]).length);
  });

  it("says why when there is no paired target, or no journal", async () => {
    const localOnly = await connect({ registry: new FakeTargetRegistry([LOCAL]) });
    const noJournal = await connect({ hasJournal: false });

    expect(await localOnly.read(ORCA_AGENTS_STATUS_RESOURCE_URI)).toEqual({
      error: { code: "not_supported", message: NO_PAIRED_TARGET_MESSAGE, retryable: false },
    });
    expect(await noJournal.read(ORCA_AGENTS_STATUS_RESOURCE_URI)).toEqual({
      error: { code: "not_supported", message: NO_JOURNAL_MESSAGE, retryable: false },
    });
  });
});

describe("orca://notifications", () => {
  it("shows the notifications still shown, newest last", async () => {
    const { read, backend } = await connect();
    await read(ORCA_NOTIFICATIONS_RESOURCE_URI);
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);

    stream.emit({ type: "data", data: NOTIFICATION_CHAT_FINISHED });
    stream.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    stream.emit({ type: "data", data: DISMISS_CHAT_NOTIFICATION });
    const body = await read(ORCA_NOTIFICATIONS_RESOURCE_URI);

    expect(body.notifications).toEqual([
      expect.objectContaining({
        kind: "notification",
        agentState: "done",
        untrusted: expect.objectContaining({
          notificationId: NOTIFICATION_TERMINAL_DONE.notificationId,
        }),
      }),
    ]);
  });

  it("keeps the newest notifications within the output limit, counting the rest", async () => {
    const { read, backend } = await connect({ variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "2048" } });
    await read(ORCA_NOTIFICATIONS_RESOURCE_URI);
    const stream = backend.stream("alpha", STREAM_METHODS.notifications);
    for (let index = 0; index < 10; index += 1) {
      stream.emit({
        type: "data",
        data: { ...NOTIFICATION_TERMINAL_DONE, notificationId: `n-${index}` },
      });
    }

    const body = await read(ORCA_NOTIFICATIONS_RESOURCE_URI);
    const kept = body.notifications as { untrusted: { notificationId: string } }[];

    expect(kept.at(-1)?.untrusted.notificationId).toBe("n-9");
    expect(body.omittedCount).toBe(10 - kept.length);
  });

  it("says why when there is no paired target", async () => {
    const { read } = await connect({ registry: new FakeTargetRegistry([LOCAL]) });

    expect(await read(ORCA_NOTIFICATIONS_RESOURCE_URI)).toMatchObject({
      error: { code: "not_supported" },
    });
  });
});

describe("live resources: a read the audit log cannot record", () => {
  it.each([
    [ORCA_AGENTS_STATUS_RESOURCE_URI, "agents"],
    [ORCA_NOTIFICATIONS_RESOURCE_URI, "notifications"],
  ])(
    "%s answers the call's error and no content, then the content once recorded",
    async (uri, key) => {
      const { read, backend, audit } = await connect();
      await read(uri);
      backend
        .stream("alpha", STREAM_METHODS.sessionTabs)
        .emit({ type: "data", data: TABS_TERMINAL_AGENT });
      backend
        .stream("alpha", STREAM_METHODS.notifications)
        .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
      audit.isBroken = true;

      const refused = await read(uri);
      audit.isBroken = false;
      const later = await read(uri);

      expect(refused).toEqual({
        error: { code: "internal", message: AUDIT_UNAVAILABLE_MESSAGE, retryable: false },
      });
      expect(later[key]).toHaveLength(1);
    },
  );

  it("passes on any other failure of the read", async () => {
    const result = await readRecorded(async () => {
      throw new Error("not an audit failure");
    }).catch((error: Error) => error.message);

    expect(result).toBe("not an audit failure");
  });
});

describe("live resource updates", () => {
  it("publishes one update per resource per interval, and none after stopping", async () => {
    vi.useFakeTimers();
    const { journal, read, backend } = await connect();
    const published: string[] = [];
    const stop = startLiveResourceUpdates({
      journal,
      publisher: { resourceUpdated: (uri) => published.push(uri), resourcesChanged: () => {} },
      intervalMs: 100,
    });
    await read(ORCA_NOTIFICATIONS_RESOURCE_URI);
    const notifications = backend.stream("alpha", STREAM_METHODS.notifications);

    notifications.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    notifications.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    backend
      .stream("alpha", STREAM_METHODS.sessionTabs)
      .emit({ type: "data", data: TABS_TERMINAL_AGENT });
    vi.advanceTimersByTime(100);
    notifications.emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    stop();
    vi.advanceTimersByTime(100);

    expect(published.sort()).toEqual([
      ORCA_AGENTS_STATUS_RESOURCE_URI,
      ORCA_NOTIFICATIONS_RESOURCE_URI,
    ]);
  });

  it("tells a 2026-07-28 client listening to the resource that it changed", async () => {
    const { journal, read, backend, connection } = await connect({ pinnedVersion: "2026-07-28" });
    const stop = startLiveResourceUpdates({
      journal,
      publisher: connection.events.publisher,
      intervalMs: 1,
    });
    const updates: string[] = [];
    connection.client.setNotificationHandler("notifications/resources/updated", (notification) => {
      updates.push(notification.params.uri);
    });
    await connection.client.listen({ resourceSubscriptions: [ORCA_NOTIFICATIONS_RESOURCE_URI] });
    await read(ORCA_NOTIFICATIONS_RESOURCE_URI);

    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    await vi.waitFor(() => expect(updates).toEqual([ORCA_NOTIFICATIONS_RESOURCE_URI]));
    stop();
  });

  it("uses a one-second interval by default", async () => {
    vi.useFakeTimers();
    const { journal, read, backend } = await connect();
    const published: string[] = [];
    startLiveResourceUpdates({
      journal,
      publisher: { resourceUpdated: (uri) => published.push(uri), resourcesChanged: () => {} },
    });
    await read(ORCA_NOTIFICATIONS_RESOURCE_URI);

    backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    vi.advanceTimersByTime(999);
    const before = published.length;
    vi.advanceTimersByTime(1);

    expect(before).toBe(0);
    expect(published).toEqual([ORCA_NOTIFICATIONS_RESOURCE_URI]);
  });
});

/** A gate that refuses every caller every stream on one target, as an allow-list would. */
function refusingTarget(target: string): (gate: PolicyGate) => PolicyGate {
  return (gate) => ({
    ...gate,
    openServerSubscription: (request) => gate.openServerSubscription(request),
    authorizeStreamRead: async (query) =>
      query.target.name === target
        ? { allowed: false, reason: "target_not_allowed", message: "Not this target." }
        : gate.authorizeStreamRead(query),
    recordStreamRead: (record) => gate.recordStreamRead(record),
    readPage: (query) => gate.readPage(query),
  });
}
