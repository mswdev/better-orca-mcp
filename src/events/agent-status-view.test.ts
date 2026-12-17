import { describe, expect, it } from "vitest";
import type { TargetName } from "../fleet/target.js";
import type { ServerStreamName } from "../policy/gate.js";
import { WITHHELD } from "../redaction.js";
import {
  SESSION_ID,
  STATUS_OPENING,
  STATUS_REMOVED,
  STATUS_UPDATE,
  TABS_TERMINAL_AGENT,
  TABS_TERMINAL_OPENED,
  TABS_WORKTREE_REMOVED,
  TERMINAL_HANDLE,
  WORKTREE_ID,
} from "../test-support/events/stream-fixtures.js";
import { AgentStatusView, MAX_AGENTS_PER_TARGET } from "./agent-status-view.js";
import { reduceStreamData } from "./stream-reducers.js";

const ALPHA = "alpha" as TargetName;
const BOTH: readonly ServerStreamName[] = ["agentStatus", "sessionTabs"];

/** Applies one recorded event to the view. */
function apply(view: AgentStatusView, stream: ServerStreamName, data: unknown): void {
  view.apply({ target: ALPHA, stream, reduction: reduceStreamData(stream, data) });
}

/** A tab frame for a worktree with one terminal agent per handle. */
function frame(worktree: string, handles: readonly string[]): unknown {
  const [tab] = TABS_TERMINAL_AGENT.tabs;
  return {
    type: "updated",
    worktree,
    tabs: handles.map((handle) => ({
      ...tab,
      agentStatus: { ...tab?.agentStatus, terminalHandle: handle },
    })),
  };
}

describe("AgentStatusView: terminal agents", () => {
  it("lists a terminal tab's agent by its handle", () => {
    const view = new AgentStatusView();

    apply(view, "sessionTabs", TABS_TERMINAL_AGENT);

    expect(view.list(ALPHA, BOTH)).toEqual([
      {
        target: ALPHA,
        agent: `t.${TERMINAL_HANDLE}`,
        kind: "terminal",
        stream: "sessionTabs",
        state: "done",
        agentType: "claude",
        updatedAt: 1797282645426,
        untrusted: {
          worktreeId: WORKTREE_ID,
          prompt: "hello terminal",
          lastAssistantMessage: "Stub reply: hello terminal",
        },
      },
    ]);
  });

  it("lists no agent for a terminal without one", () => {
    const view = new AgentStatusView();

    apply(view, "sessionTabs", TABS_TERMINAL_OPENED);

    expect(view.list(ALPHA, BOTH)).toEqual([]);
  });

  it("replaces a worktree's agents with its next frame, leaving other worktrees alone", () => {
    const view = new AgentStatusView();

    apply(view, "sessionTabs", frame("w-1", ["term_a", "term_b"]));
    apply(view, "sessionTabs", frame("w-2", ["term_c"]));
    apply(view, "sessionTabs", frame("w-1", ["term_b"]));

    expect(view.list(ALPHA, BOTH).map((item) => item.agent)).toEqual(["t.term_c", "t.term_b"]);
  });

  it("drops a removed worktree's agents", () => {
    const view = new AgentStatusView();

    apply(view, "sessionTabs", TABS_TERMINAL_AGENT);
    apply(view, "sessionTabs", TABS_WORKTREE_REMOVED);

    expect(view.list(ALPHA, BOTH)).toEqual([]);
  });

  it("replaces every terminal agent with the opening snapshot, keeping chats", () => {
    const view = new AgentStatusView();
    apply(view, "agentStatus", STATUS_OPENING);
    apply(view, "sessionTabs", frame("w-1", ["term_a"]));

    apply(view, "sessionTabs", { type: "snapshots", snapshots: [frame("w-2", ["term_b"])] });

    expect(view.list(ALPHA, BOTH).map((item) => item.agent)).toEqual([
      `s.${SESSION_ID}`,
      "t.term_b",
    ]);
  });

  it("changes no agent for a tab frame that was withheld as too large to check", () => {
    const view = new AgentStatusView();
    view.apply({
      target: ALPHA,
      stream: "sessionTabs",
      reduction: {
        isOpening: false,
        events: [{ kind: "updated", tabs: [{ terminal: "term_x", agent: { state: "working" } }] }],
      },
    });

    apply(view, "sessionTabs", { withheld: WITHHELD });

    expect(view.list(ALPHA, BOTH).map((item) => item.agent)).toEqual(["t.term_x"]);
  });

  it("replaces the agents of frames that name no worktree as one group", () => {
    const view = new AgentStatusView();
    const anonymous = {
      kind: "updated",
      tabs: [{ terminal: "term_x", agent: { state: "working" } }],
    };

    view.apply({
      target: ALPHA,
      stream: "sessionTabs",
      reduction: { isOpening: false, events: [anonymous] },
    });
    view.apply({
      target: ALPHA,
      stream: "sessionTabs",
      reduction: { isOpening: false, events: [{ kind: "updated" }] },
    });

    expect(view.list(ALPHA, BOTH)).toEqual([]);
  });

  it("keeps a terminal agent with no type, time or text as its state alone", () => {
    const view = new AgentStatusView();
    const bare = {
      kind: "updated",
      tabs: [{ terminal: "term_x", agent: { state: "working" } }],
      untrusted: { worktreeId: "w" },
    };

    view.apply({
      target: ALPHA,
      stream: "sessionTabs",
      reduction: { isOpening: false, events: [bare] },
    });

    expect(view.list(ALPHA, BOTH)).toEqual([
      {
        target: ALPHA,
        agent: "t.term_x",
        kind: "terminal",
        stream: "sessionTabs",
        state: "working",
        untrusted: { worktreeId: "w" },
      },
    ]);
  });
});

describe("AgentStatusView: chats", () => {
  it("lists each chat of the snapshot by its session id", () => {
    const view = new AgentStatusView();

    apply(view, "agentStatus", STATUS_OPENING);

    expect(view.list(ALPHA, BOTH)).toEqual([
      expect.objectContaining({
        agent: `s.${SESSION_ID}`,
        kind: "chat",
        stream: "agentStatus",
        state: "working",
        agentType: "claude",
        untrusted: {
          worktreeId: WORKTREE_ID,
          latestPrompt: "Summarise the diff",
          lastAssistantMessage: "Reading the files now.",
          conversationName: "Diff summary",
        },
      }),
    ]);
    expect(view.list(ALPHA, BOTH)[0]).not.toHaveProperty("worktreeId");
  });

  it("updates a chat's status and drops a removed chat", () => {
    const view = new AgentStatusView();
    apply(view, "agentStatus", STATUS_OPENING);

    apply(view, "agentStatus", STATUS_UPDATE);
    const updated = view.list(ALPHA, BOTH).map((item) => item.state);
    apply(view, "agentStatus", STATUS_REMOVED);

    expect(updated).toEqual(["attention"]);
    expect(view.list(ALPHA, BOTH)).toEqual([]);
  });

  it("keeps a chat with a null status and no workspace, and ignores events it cannot use", () => {
    const view = new AgentStatusView();
    const events = [
      { kind: "status", sessionId: "c-2", status: null, agent: "codex" },
      { kind: "status" },
      { kind: "snapshot", sessions: "not a list" },
      { kind: "removed" },
    ];

    view.apply({ target: ALPHA, stream: "agentStatus", reduction: { isOpening: false, events } });

    expect(view.list(ALPHA, BOTH)).toEqual([
      {
        target: ALPHA,
        agent: "s.c-2",
        kind: "chat",
        stream: "agentStatus",
        state: null,
        agentType: "codex",
        untrusted: {},
      },
    ]);
  });

  it("ignores events of the notification stream", () => {
    const view = new AgentStatusView();

    view.apply({
      target: ALPHA,
      stream: "notifications",
      reduction: { isOpening: false, events: [{ kind: "status", sessionId: "c" }] },
    });

    expect(view.list(ALPHA, BOTH)).toEqual([]);
  });
});

describe("AgentStatusView: staleness, streams and the cap", () => {
  it("marks one stream's agents stale, until the stream reports them again", () => {
    const view = new AgentStatusView();
    apply(view, "agentStatus", STATUS_OPENING);
    apply(view, "sessionTabs", TABS_TERMINAL_AGENT);

    view.markStale(ALPHA, "agentStatus");
    const stale = view.list(ALPHA, BOTH).map((item) => item.stale);
    apply(view, "agentStatus", STATUS_UPDATE);

    expect(stale).toEqual([true, undefined]);
    expect(view.list(ALPHA, BOTH).map((item) => item.stale)).toEqual([undefined, undefined]);
  });

  it("lists only the streams the reader may read", () => {
    const view = new AgentStatusView();
    apply(view, "agentStatus", STATUS_OPENING);
    apply(view, "sessionTabs", TABS_TERMINAL_AGENT);

    expect(view.list(ALPHA, ["sessionTabs"]).map((item) => item.kind)).toEqual(["terminal"]);
  });

  it("leaves out agents past the cap, and counts only those still left out", () => {
    const view = new AgentStatusView();
    const handles = Array.from(
      { length: MAX_AGENTS_PER_TARGET + 2 },
      (_, index) => `term_${index}`,
    );

    apply(view, "sessionTabs", frame("w-1", handles));
    const listed = view.list(ALPHA, BOTH).length;
    const omitted = view.omittedCount(ALPHA);
    apply(view, "sessionTabs", frame("w-1", handles));
    const omittedAgain = view.omittedCount(ALPHA);
    apply(view, "sessionTabs", TABS_WORKTREE_REMOVED);
    apply(view, "sessionTabs", { ...TABS_WORKTREE_REMOVED, worktree: "w-1" });

    expect(listed).toBe(MAX_AGENTS_PER_TARGET);
    expect(omitted).toBe(2);
    expect(omittedAgain).toBe(2);
    expect(view.omittedCount(ALPHA)).toBe(0);
  });

  it("makes room by dropping a stale agent first", () => {
    const view = new AgentStatusView();
    const handles = Array.from({ length: MAX_AGENTS_PER_TARGET }, (_, index) => `term_${index}`);
    apply(view, "agentStatus", STATUS_OPENING);
    apply(view, "sessionTabs", frame("w-1", handles.slice(1)));
    view.markStale(ALPHA, "agentStatus");

    apply(view, "sessionTabs", frame("w-2", ["term_new"]));

    expect(view.list(ALPHA, BOTH).map((item) => item.agent)).not.toContain(`s.${SESSION_ID}`);
    expect(view.list(ALPHA, BOTH).map((item) => item.agent)).toContain("t.term_new");
    expect(view.omittedCount(ALPHA)).toBe(0);
  });

  it("forgets a chat left out once it is removed, and remembers at most the cap", () => {
    const view = new AgentStatusView();
    const handles = Array.from({ length: MAX_AGENTS_PER_TARGET }, (_, index) => `term_${index}`);
    apply(view, "sessionTabs", frame("w-1", handles));
    const chats = Array.from({ length: MAX_AGENTS_PER_TARGET + 1 }, (_, index) => ({
      kind: "status",
      sessionId: `chat-session-${index}`,
      status: "idle",
    }));

    view.apply({
      target: ALPHA,
      stream: "agentStatus",
      reduction: { isOpening: false, events: chats },
    });
    const omitted = view.omittedCount(ALPHA);
    apply(view, "agentStatus", { type: "removed", sessionIds: ["chat-session-0"] });

    expect(omitted).toBe(MAX_AGENTS_PER_TARGET);
    expect(view.omittedCount(ALPHA)).toBe(MAX_AGENTS_PER_TARGET - 1);
  });

  it("knows nothing of a target it never heard of", () => {
    expect(new AgentStatusView().list("beta" as TargetName, BOTH)).toEqual([]);
    expect(new AgentStatusView().omittedCount("beta" as TargetName)).toBe(0);
  });
});
