import { describe, expect, it } from "vitest";
import { MAX_UNTRUSTED_TEXT_LENGTH, TRUNCATION_MARKER } from "../policy/access/untrusted-text.js";
import {
  CHAT_NOTIFICATION_ID,
  DISMISS_CHAT_NOTIFICATION,
  NOTIFICATION_CHAT_FINISHED,
  NOTIFICATION_TERMINAL_DONE,
  NOTIFICATIONS_READY,
  OTHER_WORKTREE_ID,
  SESSION_ID,
  SESSION_SUMMARY,
  STATUS_APPROVAL,
  STATUS_NAMING_SNAPSHOT,
  STATUS_OPENING,
  STATUS_REMOVED,
  STATUS_UPDATE,
  TABS_OPENING,
  TABS_TERMINAL_AGENT,
  TABS_TERMINAL_OPENED,
  TABS_WORKTREE_REMOVED,
  TERMINAL_HANDLE,
  WORKTREE_ID,
} from "../test-support/events/stream-fixtures.js";
import { jsonBytes, type ReducedEvent } from "./journal-types.js";
import {
  EVENT_HEADER_BYTES,
  fitEvent,
  fitStoredEvent,
  OMITTED_COUNT_FIELD,
  RepeatedFrameFilter,
  reduceStreamData,
  TRUNCATED_FIELD,
} from "./stream-reducers.js";

/** Large enough that no fixture is cut. */
const ROOMY = 64 * 1024;

/** A credential-shaped value the content redactor removes. */
const PAIRING_LINK = "orca://pair?code=fake-pairing-code-for-tests";

describe("reduceStreamData: session.tabs.subscribeAll", () => {
  it("marks the snapshots event as the opening, one snapshot per frame", () => {
    const data = { ...TABS_OPENING, snapshots: [TABS_TERMINAL_OPENED, TABS_TERMINAL_AGENT] };

    const reduction = reduceStreamData("sessionTabs", data);

    expect(reduction.isOpening).toBe(true);
    expect(reduction.events.map((event) => event.kind)).toEqual(["snapshot", "snapshot"]);
  });

  it("keeps an opening with no worktree as no event", () => {
    expect(reduceStreamData("sessionTabs", TABS_OPENING)).toEqual({
      isOpening: true,
      events: [],
    });
  });

  it("keeps only a frame's promised fields, with titles as untrusted text", () => {
    const reduction = reduceStreamData("sessionTabs", TABS_TERMINAL_OPENED);

    expect(reduction).toEqual({
      isOpening: false,
      events: [
        {
          kind: "updated",
          worktreeId: WORKTREE_ID,
          tabs: [
            {
              type: "terminal",
              tabId: TABS_TERMINAL_OPENED.tabs[0]?.id,
              untrusted: { title: "user@host: ~/project" },
            },
          ],
        },
      ],
    });
  });

  it("keeps a terminal agent's status, its handle, and its text as untrusted", () => {
    const [event] = reduceStreamData("sessionTabs", TABS_TERMINAL_AGENT).events;

    expect(event?.tabs).toEqual([
      expect.objectContaining({
        terminal: TERMINAL_HANDLE,
        agent: {
          state: "done",
          agentType: "claude",
          updatedAt: 1797282645426,
          stateStartedAt: 1797282645422,
          untrusted: {
            prompt: "hello terminal",
            lastAssistantMessage: "Stub reply: hello terminal",
          },
        },
      }),
    ]);
    expect(JSON.stringify(event)).not.toContain("transcript");
  });

  it("keeps a removed worktree's frame as removed", () => {
    const [event] = reduceStreamData("sessionTabs", TABS_WORKTREE_REMOVED).events;

    expect(event).toEqual({ kind: "updated", worktreeId: WORKTREE_ID, removed: true, tabs: [] });
  });

  it("leaves out a tab without the promised shape, and an id that holds a credential", () => {
    const data = {
      type: "updated",
      worktree: `${WORKTREE_ID}?${PAIRING_LINK}`,
      tabs: [{ type: "browser" }, { type: "terminal", id: PAIRING_LINK, title: PAIRING_LINK }],
    };

    const [event] = reduceStreamData("sessionTabs", data).events;

    expect(event).toEqual({
      kind: "updated",
      tabs: [{ type: "terminal", untrusted: { title: "[redacted]" } }],
    });
  });

  it("keeps a frame with no tab list as having no tabs, and an agent with its state alone", () => {
    const bare = { type: "updated", worktree: WORKTREE_ID };
    const agentOnly = {
      type: "updated",
      worktree: WORKTREE_ID,
      tabs: [{ type: "terminal", id: "tab-1", agentStatus: { state: "working" } }],
    };

    expect(reduceStreamData("sessionTabs", bare).events).toEqual([
      { kind: "updated", worktreeId: WORKTREE_ID, tabs: [] },
    ]);
    expect(reduceStreamData("sessionTabs", agentOnly).events[0]?.tabs).toEqual([
      {
        type: "terminal",
        tabId: "tab-1",
        agent: { state: "working", untrusted: {} },
        untrusted: {},
      },
    ]);
  });

  it("keeps a frame without the promised shape as its kind alone", () => {
    expect(reduceStreamData("sessionTabs", { type: "updated" }).events).toEqual([
      { kind: "updated" },
    ]);
  });

  it("treats snapshots that are not a list as an opening with no worktree", () => {
    expect(reduceStreamData("sessionTabs", { type: "snapshots" })).toEqual({
      isOpening: true,
      events: [],
    });
  });
});

describe("reduceStreamData: notifications.subscribe", () => {
  it("marks ready as the opening and keeps nothing of it", () => {
    expect(reduceStreamData("notifications", NOTIFICATIONS_READY)).toEqual({
      isOpening: true,
      events: [],
    });
  });

  it("keeps a notification's ids, source and time, and its text as untrusted", () => {
    const [event] = reduceStreamData("notifications", NOTIFICATION_CHAT_FINISHED).events;

    expect(event).toEqual({
      kind: "notification",
      source: "agent-task-complete",
      notificationId: CHAT_NOTIFICATION_ID,
      worktreeId: WORKTREE_ID,
      paneKey: NOTIFICATION_CHAT_FINISHED.paneKey,
      emittedAt: 1797282569847,
      untrusted: {
        title: "project / feature - Claude finished",
        body: "Stub reply: hello from the probe",
      },
    });
  });

  it("never passes on the execution host, which can name another runtime", () => {
    const [event] = reduceStreamData("notifications", NOTIFICATION_CHAT_FINISHED).events;

    expect(JSON.stringify(event)).not.toContain("fake-runtime");
  });

  it("keeps a terminal agent's state", () => {
    const [event] = reduceStreamData("notifications", NOTIFICATION_TERMINAL_DONE).events;

    expect(event).toMatchObject({ kind: "notification", agentState: "done" });
  });

  it("keeps a dismissal's notification id", () => {
    expect(reduceStreamData("notifications", DISMISS_CHAT_NOTIFICATION).events).toEqual([
      { kind: "dismiss", notificationId: CHAT_NOTIFICATION_ID },
    ]);
  });

  it("keeps a dismissal with no id as its kind alone", () => {
    expect(reduceStreamData("notifications", { type: "dismiss" }).events).toEqual([
      { kind: "dismiss" },
    ]);
  });

  it("keeps a dismissal whose id holds a credential as its kind alone", () => {
    const data = { type: "dismiss", notificationId: PAIRING_LINK };

    expect(reduceStreamData("notifications", data).events).toEqual([{ kind: "dismiss" }]);
  });

  it("keeps a notification without the promised shape as its kind alone", () => {
    expect(reduceStreamData("notifications", { type: "notification" }).events).toEqual([
      { kind: "notification" },
    ]);
  });

  it("removes a credential from a notification's text and cuts an over-long body", () => {
    const body = `${PAIRING_LINK} ${"x".repeat(MAX_UNTRUSTED_TEXT_LENGTH * 2)}`;
    const data = { type: "notification", source: "agent-task-complete", body };

    const [event] = reduceStreamData("notifications", data).events;
    const kept = (event?.untrusted as Record<string, string> | undefined)?.body ?? "";

    expect(kept).not.toContain("fake-pairing-code");
    expect(kept.length).toBe(MAX_UNTRUSTED_TEXT_LENGTH);
    expect(kept.endsWith(TRUNCATION_MARKER)).toBe(true);
  });
});

describe("reduceStreamData: agentSession.subscribeStatus", () => {
  it("keeps nothing of a naming-only snapshot", () => {
    expect(reduceStreamData("agentStatus", STATUS_NAMING_SNAPSHOT)).toEqual({
      isOpening: false,
      events: [],
    });
  });

  it("marks the full snapshot as the opening and keeps each chat's summary", () => {
    const reduction = reduceStreamData("agentStatus", STATUS_OPENING);

    expect(reduction).toEqual({
      isOpening: true,
      events: [
        {
          kind: "snapshot",
          sessions: [
            {
              sessionId: SESSION_ID,
              workspaceId: WORKTREE_ID,
              agent: "claude",
              status: "working",
              updatedAt: SESSION_SUMMARY.updatedAt,
              statusStartedAt: SESSION_SUMMARY.statusStartedAt,
              awaitsAnswer: false,
              untrusted: {
                latestPrompt: "Summarise the diff",
                lastAssistantMessage: "Reading the files now.",
                conversationName: "Diff summary",
              },
            },
          ],
        },
      ],
    });
  });

  it("leaves out a summary without the promised shape, and treats a missing list as empty", () => {
    const data = { type: "snapshot", sessions: [{ sessionId: 1 }] };

    expect(reduceStreamData("agentStatus", data).events).toEqual([
      { kind: "snapshot", sessions: [] },
    ]);
    expect(reduceStreamData("agentStatus", { type: "snapshot" }).events).toEqual([
      { kind: "snapshot", sessions: [] },
    ]);
  });

  it("keeps a status update with its turn outcome and a null status", () => {
    const data = {
      type: "status",
      session: { ...SESSION_SUMMARY, status: null, turnOutcome: "done" },
    };

    const [event] = reduceStreamData("agentStatus", data).events;

    expect(event).toMatchObject({ kind: "status", status: null, turnOutcome: "done" });
  });

  it("keeps a status whose session id holds a credential as its kind alone", () => {
    const data = { type: "status", session: { ...SESSION_SUMMARY, sessionId: PAIRING_LINK } };

    expect(reduceStreamData("agentStatus", data).events).toEqual([{ kind: "status" }]);
  });

  it("keeps a status update and a removal", () => {
    expect(reduceStreamData("agentStatus", STATUS_UPDATE).events[0]).toMatchObject({
      kind: "status",
      status: "attention",
      awaitsAnswer: true,
    });
    expect(reduceStreamData("agentStatus", STATUS_REMOVED).events).toEqual([
      { kind: "removed", sessionIds: [SESSION_ID] },
    ]);
  });

  it("says a chat waits on an approval, without the command it would run", () => {
    const event = reduceStreamData("agentStatus", STATUS_APPROVAL).events[0];

    expect(event).toMatchObject({ kind: "status", status: "attention", awaitsApproval: true });
    expect(JSON.stringify(event)).not.toContain(STATUS_APPROVAL.session.awaitsApproval.input);
  });

  it("keeps a removal without the promised shape as its kind alone", () => {
    expect(reduceStreamData("agentStatus", { type: "removed" }).events).toEqual([
      { kind: "removed" },
    ]);
  });
});

describe("reduceStreamData: kinds not modelled", () => {
  it.each([
    ["agentStatus", { type: "turnCompleted", text: "secret" }, "turnCompleted"],
    ["sessionTabs", { type: "resync", tabs: [] }, "resync"],
    ["notifications", { type: "batch", items: [1] }, "batch"],
    ["notifications", { type: "not a word!" }, "unknown"],
    ["notifications", { kind: "no type" }, "unknown"],
    ["notifications", "a bare string", "unknown"],
    ["notifications", null, "unknown"],
  ] as const)("keeps %s's %j as its kind alone", (stream, data, kind) => {
    expect(reduceStreamData(stream, data)).toEqual({ isOpening: false, events: [{ kind }] });
  });
});

describe("fitStoredEvent", () => {
  it("fits an event within the cap once the header is added", () => {
    const maxEventBytes = 1024;
    const tabs = Array.from({ length: 40 }, () => TABS_TERMINAL_AGENT.tabs[0]);
    const [reduced] = reduceStreamData("sessionTabs", { ...TABS_TERMINAL_AGENT, tabs }).events;

    const event = fitStoredEvent(reduced as ReducedEvent, maxEventBytes);
    const header = {
      sequence: Number.MAX_SAFE_INTEGER,
      target: "t".repeat(63),
      stream: "notifications",
      receivedAt: new Date(0).toISOString(),
    };

    expect(jsonBytes({ ...event, ...header })).toBeLessThanOrEqual(maxEventBytes);
    expect(event[OMITTED_COUNT_FIELD]).toBeGreaterThan(0);
  });
});

describe("fitEvent", () => {
  it("keeps an event within the cap as it is", () => {
    const event = { kind: "dismiss", notificationId: "n-1" };

    expect(fitEvent(event, ROOMY)).toBe(event);
  });

  it("drops items from the end of the list, counting them, until it fits", () => {
    const event = {
      kind: "snapshot",
      sessions: Array.from({ length: 10 }, (_, index) => ({ index })),
    };
    const maxBytes = jsonBytes({
      ...event,
      sessions: event.sessions.slice(0, 4),
      [OMITTED_COUNT_FIELD]: 6,
    });

    expect(fitEvent(event, maxBytes)).toEqual({
      kind: "snapshot",
      sessions: event.sessions.slice(0, 4),
      [OMITTED_COUNT_FIELD]: 6,
    });
  });

  it("keeps an event that does not fit even with an empty list as its kind alone", () => {
    const event = { kind: "updated", worktreeId: "w".repeat(200), tabs: [{ a: 1 }] };

    expect(fitEvent(event, 100)).toEqual({ kind: "updated", [TRUNCATED_FIELD]: true });
  });

  it("keeps an event with no list that does not fit as its kind alone", () => {
    const event = { kind: "notification", untrusted: { body: "b".repeat(500) } };

    expect(fitEvent(event, 100)).toEqual({ kind: "notification", [TRUNCATED_FIELD]: true });
  });

  it("leaves room for the header", () => {
    expect(EVENT_HEADER_BYTES).toBeGreaterThan(
      jsonBytes({
        sequence: Number.MAX_SAFE_INTEGER,
        target: "t".repeat(63),
        stream: "notifications",
        receivedAt: new Date(0).toISOString(),
      }),
    );
  });
});

describe("RepeatedFrameFilter", () => {
  const frame = { kind: "updated", worktreeId: WORKTREE_ID, tabs: [] };

  it("drops an updated frame identical to its worktree's last one", () => {
    const filter = new RepeatedFrameFilter();

    filter.filter({ isOpening: false, events: [frame] });
    const second = filter.filter({ isOpening: false, events: [{ ...frame }] });

    expect(second.events).toEqual([]);
  });

  it("keeps a frame that changed, and a frame with no worktree", () => {
    const filter = new RepeatedFrameFilter();
    const changed = { ...frame, tabs: [{ type: "terminal" }] };
    const anonymous = { kind: "updated", tabs: [] };

    filter.filter({ isOpening: false, events: [frame, anonymous] });
    const second = filter.filter({ isOpening: false, events: [changed, anonymous] });

    expect(second.events).toEqual([changed, anonymous]);
  });

  it("forgets a removed worktree", () => {
    const filter = new RepeatedFrameFilter();

    filter.filter({ isOpening: false, events: [frame] });
    filter.filter({ isOpening: false, events: [{ ...frame, removed: true }] });
    const afterRemoval = filter.filter({ isOpening: false, events: [frame] });

    expect(afterRemoval.events).toEqual([frame]);
  });

  it("forgets every worktree on a new opening, and remembers the opening's frames", () => {
    const filter = new RepeatedFrameFilter();
    const other = { ...frame, worktreeId: OTHER_WORKTREE_ID };

    filter.filter({ isOpening: false, events: [other] });
    filter.filter({ isOpening: true, events: [{ ...frame, kind: "snapshot" }] });
    const after = filter.filter({ isOpening: false, events: [other, frame] });

    expect(after.events).toEqual([other]);
  });
});
