import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrcaBackendError } from "../backend/errors.js";
import { createClassificationLookup } from "../catalog/classification-lookup.js";
import { createLocalTarget, type Target } from "../fleet/target.js";
import { CursorError } from "../policy/access/item-pages.js";
import { isCallEvent } from "../policy/audit-event.js";
import { AuditUnavailableError, type PolicyGate } from "../policy/gate.js";
import {
  DISMISS_CHAT_NOTIFICATION,
  NOTIFICATION_CHAT_FINISHED,
  NOTIFICATION_TERMINAL_DONE,
  NOTIFICATIONS_READY,
  STATUS_OPENING,
  STRUCTURED_SESSION_REFUSAL,
  TABS_OPENING,
  TABS_TERMINAL_AGENT,
  TABS_TERMINAL_OPENED,
  TERMINAL_HANDLE,
} from "../test-support/events/stream-fixtures.js";
import { pairedTarget } from "../test-support/gate/gate-fakes.js";
import {
  buildJournalWorld,
  everyStreamReadLookup,
  type JournalWorldOptions,
  OBSERVER,
  STREAM_METHODS,
  TEST_JOURNAL_SETTINGS,
} from "../test-support/gate/stream-fakes.js";
import {
  EventJournal,
  LOCAL_UNAVAILABLE_MESSAGE,
  MAX_RECENT_NOTIFICATIONS,
  STREAM_REFUSED_LOG_MESSAGE,
} from "./event-journal.js";
import { createJournalCursor } from "./journal-cursor.js";
import { WATCH_LIMIT_MESSAGE } from "./watched-targets.js";

const ALPHA = pairedTarget("alpha");
const BETA = pairedTarget("beta");
const LOCAL = createLocalTarget();
const LIMIT = 100;

/** A credential-shaped value the content redactor removes. */
const PAIRING_LINK = "orca://pair?code=fake-pairing-code-for-tests";

/** A journal over the real gate, with every stream of the table classed `read`. */
function world(options: JournalWorldOptions = {}) {
  return buildJournalWorld({ lookup: everyStreamReadLookup(), ...options });
}

/** Reads every event after a cursor, as the observer. */
function read(journal: EventJournal, cursor?: string, targets: readonly Target[] = [ALPHA]) {
  return journal.read({
    caller: OBSERVER,
    targets,
    limit: LIMIT,
    ...(cursor === undefined ? {} : { cursor }),
  });
}

/** What a cursor holds, as text. */
function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, "base64url").toString("utf8");
}

/** Emits a data event on a target's stream. */
function emit(
  built: ReturnType<typeof world>,
  where: { target?: string; method: string },
  data: unknown,
) {
  built.backend.stream(where.target ?? "alpha", where.method).emit({ type: "data", data });
}

const NOTIFICATIONS = { method: STREAM_METHODS.notifications };
const TABS = { method: STREAM_METHODS.sessionTabs };

afterEach(() => {
  vi.useRealTimers();
});

describe("EventJournal.read: watching", () => {
  it("starts watching on the first read and answers no events and a cursor", async () => {
    const built = world();

    const first = await read(built.journal);

    expect(first.events).toEqual([]);
    expect(first.more).toBe(false);
    expect(first.cursor).toEqual(expect.any(String));
    expect(built.backend.streams.map((stream) => stream.request.operation.name).sort()).toEqual(
      Object.values(STREAM_METHODS).sort(),
    );
    expect(first.targets).toEqual([
      {
        target: ALPHA.name,
        watched: true,
        streams: [
          { stream: "agentStatus", operation: "rpc:agentSession.subscribeStatus", state: "live" },
          { stream: "sessionTabs", operation: "rpc:session.tabs.subscribeAll", state: "live" },
          { stream: "notifications", operation: "rpc:notifications.subscribe", state: "live" },
        ],
      },
    ]);
  });

  it("returns the events after the cursor, oldest first, with their header", async () => {
    const built = world();
    const first = await read(built.journal);

    emit(built, NOTIFICATIONS, NOTIFICATIONS_READY);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    emit(built, TABS, TABS_TERMINAL_OPENED);
    const second = await read(built.journal, first.cursor);

    expect(second.events.map((event) => [event.stream, event.kind])).toEqual([
      ["notifications", "notification"],
      ["sessionTabs", "updated"],
    ]);
    expect(second.events[0]).toMatchObject({
      sequence: 1,
      target: ALPHA.name,
      receivedAt: new Date(1_800_000_000_000).toISOString(),
      untrusted: { body: "Stub reply: hello terminal" },
    });
  });

  it("returns nothing new on a read with the latest cursor", async () => {
    const built = world();
    const first = await read(built.journal);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    const second = await read(built.journal, first.cursor);

    const third = await read(built.journal, second.cursor);

    expect(third.events).toEqual([]);
  });

  it("makes no backend call and starts no timer on a read of watched targets", async () => {
    const built = world();
    vi.useFakeTimers();
    const first = await read(built.journal);
    const callsAfterWatching = built.backend.orcaCallCount;

    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    await read(built.journal, first.cursor);
    await built.journal.readAgentStatus({ caller: OBSERVER, targets: [ALPHA] });
    await built.journal.readNotifications({ caller: OBSERVER, targets: [ALPHA] });

    expect(built.backend.orcaCallCount).toBe(callsAfterWatching);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("makes no backend call while its streams are refused, unsupported or not yet due", async () => {
    const built = world({ deny: ["rpc:notifications.subscribe"] });
    const refusal = new OrcaBackendError({
      code: "orca_error",
      orcaData: STRUCTURED_SESSION_REFUSAL,
    });
    await read(built.journal);
    built.backend
      .stream("alpha", STREAM_METHODS.agentStatus)
      .emit({ type: "error", error: refusal });
    built.backend.stream("alpha", STREAM_METHODS.sessionTabs).emit({ type: "end" });
    const callsAfterWatching = built.backend.orcaCallCount;

    built.advance(TEST_JOURNAL_SETTINGS.retryIntervalMs - 1);
    const second = await read(built.journal);

    expect(built.backend.orcaCallCount).toBe(callsAfterWatching);
    expect(second.targets[0]?.streams.map((stream) => stream.state)).toEqual([
      "unsupported",
      "ended",
      "denied",
    ]);
  });

  it("opens an ended stream again on a read after the retry interval, once", async () => {
    const built = world();
    await read(built.journal);
    built.backend.stream("alpha", STREAM_METHODS.sessionTabs).emit({ type: "end" });
    const callsAfterEnding = built.backend.orcaCallCount;

    built.advance(TEST_JOURNAL_SETTINGS.retryIntervalMs);
    const second = await read(built.journal);
    await read(built.journal);

    expect(built.backend.orcaCallCount).toBe(callsAfterEnding + 1);
    expect(second.targets[0]?.streams[1]).toMatchObject({ stream: "sessionTabs", state: "live" });
  });

  it("opens each stream once when two first reads arrive together", async () => {
    const built = world();

    await Promise.all([read(built.journal), read(built.journal)]);

    expect(built.backend.orcaCallCount).toBe(Object.keys(STREAM_METHODS).length);
  });

  it("refuses to watch a target past the cap, clearly", async () => {
    const built = world({ settings: { maxTargets: 1 } });

    const first = await read(built.journal, undefined, [ALPHA, BETA]);

    expect(first.targets[1]).toEqual({
      target: BETA.name,
      watched: false,
      streams: [],
      error: { code: "watch_limit", message: WATCH_LIMIT_MESSAGE },
    });
    expect(built.backend.streams.every((stream) => stream.request.target.name === "alpha")).toBe(
      true,
    );
  });

  it("lists local as unavailable and never watches it", async () => {
    const built = world();

    const first = await read(built.journal, undefined, [LOCAL, ALPHA]);

    expect(first.targets[0]).toEqual({
      target: LOCAL.name,
      watched: false,
      streams: [],
      error: { code: "unavailable", message: LOCAL_UNAVAILABLE_MESSAGE },
    });
    expect(built.backend.streams.some((stream) => stream.request.target.kind === "local")).toBe(
      false,
    );
  });
});

describe("EventJournal.read: limit and cursor", () => {
  it("returns at most the limit, says more remain, and resumes after the last one", async () => {
    const built = world();
    const first = await read(built.journal);
    for (const body of ["one", "two", "three"]) {
      emit(built, NOTIFICATIONS, { ...NOTIFICATION_TERMINAL_DONE, body });
    }

    const page = await built.journal.read({
      caller: OBSERVER,
      targets: [ALPHA],
      cursor: first.cursor,
      limit: 2,
    });
    const rest = await read(built.journal, page.cursor);

    expect(page.events.map((event) => event.untrusted)).toEqual([
      expect.objectContaining({ title: expect.any(String), body: "one" }),
      expect.objectContaining({ title: expect.any(String), body: "two" }),
    ]);
    expect(page.more).toBe(true);
    expect(rest.events.map((event) => (event.untrusted as { body: string }).body)).toEqual([
      "three",
    ]);
    expect(rest.more).toBe(false);
  });

  it("returns the largest page whose answer fits, and skips an event too large alone", async () => {
    const built = world();
    const first = await read(built.journal);
    const large = "x".repeat(400);
    for (const body of [large, "one", "two", "three"]) {
      emit(built, NOTIFICATIONS, { ...NOTIFICATION_TERMINAL_DONE, body });
    }
    const fits = (answer: { events: readonly unknown[] }) =>
      answer.events.length <= 2 && !JSON.stringify(answer.events).includes(large);

    const page = await built.journal.read({
      caller: OBSERVER,
      targets: [ALPHA],
      cursor: first.cursor,
      limit: LIMIT,
      fits,
    });
    const rest = await read(built.journal, page.cursor);

    expect(page.events.map((event) => (event.untrusted as { body: string }).body)).toEqual([
      "one",
      "two",
    ]);
    expect(page.omittedCount).toBe(1);
    expect(page.more).toBe(true);
    expect(rest.events.map((event) => (event.untrusted as { body: string }).body)).toEqual([
      "three",
    ]);
    expect(rest.omittedCount).toBeUndefined();
  });

  it("refuses a forged cursor", async () => {
    const built = world();

    await expect(read(built.journal, "forged")).rejects.toThrow(CursorError);
  });

  it("answers a cursor from an earlier run with a gap and what this run still holds", async () => {
    const built = world({ epoch: "this-run" });
    await read(built.journal);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    const earlier = createJournalCursor("earlier-run", new Map([[ALPHA.name, 7]]));

    const result = await read(built.journal, earlier);

    expect(result.gaps[0]).toEqual({ target: ALPHA.name, reason: "restarted" });
    expect(result.events).toHaveLength(1);
  });

  it("keeps a watched target's position in the cursor while a read leaves it out", async () => {
    const built = world();
    const first = await read(built.journal, undefined, [ALPHA, BETA]);
    emit(built, { target: "beta", ...NOTIFICATIONS }, NOTIFICATION_TERMINAL_DONE);

    const alphaOnly = await built.journal.read({
      caller: OBSERVER,
      targets: [ALPHA],
      visibleTargets: [ALPHA, BETA],
      cursor: first.cursor,
      limit: LIMIT,
    });
    const both = await read(built.journal, alphaOnly.cursor, [ALPHA, BETA]);

    expect(alphaOnly.events).toEqual([]);
    expect(both.events.map((event) => event.target)).toEqual([BETA.name]);
  });

  it("carries no position for a target the caller may not name, so a cursor learns nothing", async () => {
    const built = world({ epoch: "this-run" });
    await read(built.journal, undefined, [ALPHA, BETA]);
    const probe = createJournalCursor("this-run", new Map([[BETA.name, 0]]));

    const result = await read(built.journal, probe, [ALPHA]);

    expect(decodeCursor(result.cursor)).not.toContain("beta");
  });
});

describe("EventJournal.read: gaps", () => {
  it("reports a reconnection, a restart and an ending where they happened", async () => {
    const built = world();
    const first = await read(built.journal);

    emit(built, NOTIFICATIONS, NOTIFICATIONS_READY);
    emit(built, NOTIFICATIONS, NOTIFICATIONS_READY);
    emit(built, TABS, TABS_OPENING);
    emit(built, TABS, { orcaMcpNotice: "runtime_changed", runtimeId: "r-2" });
    built.backend.stream("alpha", STREAM_METHODS.sessionTabs).emit({ type: "end" });
    const second = await read(built.journal, first.cursor);

    expect(second.gaps).toEqual([
      { target: ALPHA.name, stream: "notifications", reason: "reconnected", sequence: 1 },
      { target: ALPHA.name, stream: "sessionTabs", reason: "runtime_changed", sequence: 2 },
      { target: ALPHA.name, stream: "sessionTabs", reason: "ended", sequence: 3 },
    ]);
  });

  it("reports events dropped to keep within the bounds", async () => {
    const built = world({ settings: { maxEventsPerTarget: 2 } });
    const first = await read(built.journal);

    for (const body of ["one", "two", "three"]) {
      emit(built, NOTIFICATIONS, { ...NOTIFICATION_TERMINAL_DONE, body });
    }
    const second = await read(built.journal, first.cursor);
    const third = await read(built.journal, second.cursor);

    expect(second.gaps).toEqual([{ target: ALPHA.name, reason: "evicted" }]);
    expect(second.events).toHaveLength(2);
    expect(third.gaps).toEqual([]);
  });

  it("keeps every stored event within the per-event cap", async () => {
    const built = world({ settings: { maxEventBytes: 1024 } });
    const first = await read(built.journal);
    const tabs = Array.from({ length: 50 }, () => TABS_TERMINAL_AGENT.tabs[0]);

    emit(built, TABS, { ...TABS_TERMINAL_AGENT, tabs });
    const second = await read(built.journal, first.cursor);

    expect(Buffer.byteLength(JSON.stringify(second.events[0]))).toBeLessThanOrEqual(1024);
  });
});

describe("EventJournal: authorization and audit", () => {
  it("gives a caller nothing from a target outside the allow-list, not even its name", async () => {
    const built = world({ targets: ["alpha"] });
    const first = await read(built.journal, undefined, [ALPHA, BETA]);

    const second = await read(built.journal, first.cursor, [ALPHA, BETA]);

    expect(JSON.stringify([first, second])).not.toContain("beta");
    expect(built.backend.streams.some((stream) => stream.request.target.name === "beta")).toBe(
      false,
    );
  });

  it("gives a caller the gate refuses nothing from a target another caller watches", async () => {
    const other = { ...OBSERVER, auth: { ...OBSERVER.auth, clientId: "client-b" } };
    const built = world({
      wrapGate: (gate) => denyingTarget(gate, { clientId: "client-b", target: "beta" }),
    });
    await read(built.journal, undefined, [ALPHA, BETA]);
    emit(built, { target: "beta", ...NOTIFICATIONS }, NOTIFICATION_TERMINAL_DONE);
    const first = await built.journal.read({ caller: other, targets: [ALPHA, BETA], limit: LIMIT });

    const second = await built.journal.read({
      caller: other,
      targets: [ALPHA, BETA],
      cursor: first.cursor,
      limit: LIMIT,
    });
    const status = await built.journal.readNotifications({ caller: other, targets: [ALPHA, BETA] });

    expect(JSON.stringify([first, second, status])).not.toContain("beta");
  });

  it("leaves out a stream a deny pattern blocks, and records the caller's denial", async () => {
    const built = world({ deny: ["rpc:notifications.subscribe"] });

    const first = await read(built.journal);

    expect(first.targets[0]?.streams[2]).toMatchObject({
      stream: "notifications",
      state: "denied",
      reason: "denied_by_pattern",
    });
    expect(
      built.audit.events
        .filter(isCallEvent)
        .filter((event) => event.kind === "decision")
        .some(
          (event) =>
            event.call.auth.clientId === "client-a" &&
            event.call.operation.name === "notifications.subscribe" &&
            !event.decision.allowed,
        ),
    ).toBe(true);
  });

  it("reports a target whose every stream is denied, with the first reason", async () => {
    const built = world({ deny: ["rpc:*"] });

    const first = await read(built.journal);

    expect(first.targets[0]).toMatchObject({
      target: ALPHA.name,
      watched: false,
      error: { code: "policy_denied", reason: "denied_by_pattern" },
    });
    expect(built.backend.orcaCallCount).toBe(0);
  });

  it("records an allowed read's counts, never its content", async () => {
    const built = world();
    const first = await read(built.journal);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);

    await read(built.journal, first.cursor);
    const records = built.audit.events.filter((event) => event.kind === "stream_read");

    expect(records.at(-1)).toMatchObject({
      auth: OBSERVER.auth,
      tool: OBSERVER.tool,
      reads: expect.arrayContaining([
        { target: ALPHA.name, stream: "notifications", eventCount: 1 },
      ]),
    });
    expect(JSON.stringify(built.audit.events)).not.toContain("hello terminal");
  });

  it("returns nothing from a read the audit log cannot record, and the same events later", async () => {
    const built = world();
    const first = await read(built.journal);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    const subscriptions = built.backend.streams.length;
    built.audit.isBroken = true;

    const refused = read(built.journal, first.cursor);
    await expect(refused).rejects.toBeInstanceOf(AuditUnavailableError);
    built.audit.isBroken = false;
    const later = await read(built.journal, first.cursor);

    expect(later.events).toEqual([
      expect.objectContaining({ stream: "notifications", kind: "notification" }),
    ]);
    expect(built.backend.streams).toHaveLength(subscriptions);
    expect(later.targets[0]?.streams.every((stream) => stream.state === "live")).toBe(true);
  });

  it("returns no agent or notification from a view read the audit log cannot record", async () => {
    const built = world();
    await read(built.journal);
    emit(built, TABS, TABS_TERMINAL_AGENT);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    built.audit.isBroken = true;
    const request = { caller: OBSERVER, targets: [ALPHA] };

    await expect(built.journal.readAgentStatus(request)).rejects.toBeInstanceOf(
      AuditUnavailableError,
    );
    await expect(built.journal.readNotifications(request)).rejects.toBeInstanceOf(
      AuditUnavailableError,
    );
    built.audit.isBroken = false;

    expect((await built.journal.readAgentStatus(request)).agents).toHaveLength(1);
    expect((await built.journal.readNotifications(request)).notifications).toHaveLength(1);
  });

  it("logs a stream the policy refuses to open once, however many targets refuse it", async () => {
    // Every table stream has a class in the catalog, so this leaves `notifications` without one.
    const lookup = createClassificationLookup(
      (["agentStatus", "sessionTabs"] as const).map((stream) => ({
        operation: `rpc:${STREAM_METHODS[stream]}`,
        operationClass: "read" as const,
        reason: "A stand-in row for this test.",
        source: "test",
      })),
    );
    const built = world({ lookup });

    await read(built.journal, undefined, [ALPHA, BETA]);

    const refusals = built.lines.filter((line) => line.includes(STREAM_REFUSED_LOG_MESSAGE));
    expect(refusals.map((line) => JSON.parse(line).stream)).toEqual(["notifications"]);
  });

  it("keeps a credential out of every output and log line", async () => {
    const built = world();
    const first = await read(built.journal);

    emit(built, NOTIFICATIONS, {
      ...NOTIFICATION_TERMINAL_DONE,
      title: PAIRING_LINK,
      body: PAIRING_LINK,
    });
    const second = await read(built.journal, first.cursor);
    const notifications = await built.journal.readNotifications({
      caller: OBSERVER,
      targets: [ALPHA],
    });

    const everything = JSON.stringify([second, notifications, built.audit.events, built.lines]);
    expect(everything).not.toContain("fake-pairing-code");
  });
});

describe("EventJournal: live views", () => {
  it("answers the latest status of every agent", async () => {
    const built = world();
    await read(built.journal);
    emit(built, { method: STREAM_METHODS.agentStatus }, STATUS_OPENING);
    emit(built, TABS, TABS_TERMINAL_AGENT);

    const status = await built.journal.readAgentStatus({
      caller: OBSERVER,
      targets: [ALPHA, LOCAL],
    });

    expect(status.agents.map((agent) => agent.agent)).toEqual([
      expect.stringMatching(/^s\./),
      `t.${TERMINAL_HANDLE}`,
    ]);
    expect(status.omittedCount).toBe(0);
    expect(status.targets.map((target) => target.target)).toEqual([ALPHA.name, LOCAL.name]);
  });

  it("marks agents stale when their stream ends, and on a restart", async () => {
    const built = world();
    await read(built.journal);
    emit(built, TABS, TABS_TERMINAL_AGENT);

    emit(built, TABS, { orcaMcpNotice: "runtime_changed", runtimeId: "r-2" });
    const status = await built.journal.readAgentStatus({ caller: OBSERVER, targets: [ALPHA] });

    expect(status.agents[0]?.stale).toBe(true);
  });

  it("answers the notifications still shown, at most the most recent few", async () => {
    const built = world({ settings: { maxEventsPerTarget: MAX_RECENT_NOTIFICATIONS * 2 } });
    await read(built.journal);
    emit(built, NOTIFICATIONS, NOTIFICATIONS_READY);
    emit(built, NOTIFICATIONS, NOTIFICATION_CHAT_FINISHED);
    emit(built, NOTIFICATIONS, NOTIFICATIONS_READY);
    emit(built, NOTIFICATIONS, DISMISS_CHAT_NOTIFICATION);
    for (let index = 0; index <= MAX_RECENT_NOTIFICATIONS; index += 1) {
      emit(built, NOTIFICATIONS, { ...NOTIFICATION_TERMINAL_DONE, notificationId: `n-${index}` });
    }

    const result = await built.journal.readNotifications({ caller: OBSERVER, targets: [ALPHA] });

    expect(result.notifications).toHaveLength(MAX_RECENT_NOTIFICATIONS);
    expect(result.notifications[0]).toMatchObject({ untrusted: { notificationId: "n-1" } });
  });

  it("answers no notifications for a target that sent none", async () => {
    const built = world();
    await read(built.journal);

    const result = await built.journal.readNotifications({ caller: OBSERVER, targets: [ALPHA] });

    expect(result.notifications).toEqual([]);
  });

  it("answers no notifications to a caller denied their stream", async () => {
    const built = world({ deny: ["rpc:notifications.subscribe"] });
    await read(built.journal);

    const result = await built.journal.readNotifications({ caller: OBSERVER, targets: [ALPHA] });

    expect(result.notifications).toEqual([]);
  });

  it("tells listeners which feed changed, only when something was stored", async () => {
    const built = world();
    const feeds: string[] = [];
    const stop = built.journal.onChange((feed) => feeds.push(feed));
    await read(built.journal);

    emit(built, NOTIFICATIONS, NOTIFICATIONS_READY);
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);
    emit(built, TABS, TABS_TERMINAL_AGENT);
    built.backend.stream("alpha", STREAM_METHODS.sessionTabs).emit({ type: "end" });
    stop();
    emit(built, NOTIFICATIONS, NOTIFICATION_TERMINAL_DONE);

    expect(feeds).toEqual(["notifications", "agents", "agents"]);
  });
});

describe("EventJournal defaults", () => {
  it("stamps events with the system clock", async () => {
    const built = world();
    const journal = new EventJournal({
      gate: built.gate,
      mode: "http",
      settings: TEST_JOURNAL_SETTINGS,
      logger: pino({ level: "silent" }),
    });
    const before = Date.now();
    const first = await read(journal);

    built.backend
      .stream("alpha", STREAM_METHODS.notifications)
      .emit({ type: "data", data: NOTIFICATION_TERMINAL_DONE });
    const second = await read(journal, first.cursor);

    expect(Date.parse(String(second.events[0]?.receivedAt))).toBeGreaterThanOrEqual(before);
  });
});

describe("EventJournal.close", () => {
  it("closes every subscription and watches nothing after", async () => {
    const built = world();
    await read(built.journal);

    await built.journal.close();
    const after = await read(built.journal, undefined, [BETA]);

    expect(built.backend.streams.every((stream) => stream.isClosed())).toBe(true);
    expect(after.targets[0]).toMatchObject({ watched: false, error: { code: "watch_limit" } });
  });
});

/** A gate that refuses one caller every stream on one target, as a per-caller policy might. */
function denyingTarget(gate: PolicyGate, rule: { clientId: string; target: string }): PolicyGate {
  return {
    ...gate,
    openServerSubscription: (request) => gate.openServerSubscription(request),
    authorizeStreamRead: async (query) =>
      query.auth.clientId === rule.clientId && query.target.name === rule.target
        ? { allowed: false, reason: "target_not_allowed", message: "Not this target." }
        : gate.authorizeStreamRead(query),
    recordStreamRead: (record) => gate.recordStreamRead(record),
    readPage: (query) => gate.readPage(query),
  };
}
