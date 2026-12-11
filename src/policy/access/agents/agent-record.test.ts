import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import {
  RECORDED_EPOCH_MS,
  recordedAgentRows,
  recordedPsAgentRow,
  recordedUuid,
} from "../../../test-support/agents/recorded-answers.js";
import { type AgentListRow, AgentListRowSchema } from "../operations/agent-list.js";
import {
  type WorktreeAgentDetails,
  WorktreeAgentDetailsSchema,
} from "../operations/worktree-ps.js";
import {
  buildInventoryEntry,
  cutText,
  describesSameAgent,
  MAX_LAST_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
} from "./agent-record.js";

const ALPHA = parseTargetName("alpha");
const SESSION_ID = recordedUuid(2);
const HANDLE = `term_${recordedUuid(8)}`;

/** The recorded terminal agent row, changed. */
function terminalRow(change: Partial<AgentListRow> = {}): AgentListRow {
  const [row] = recordedAgentRows("agent-list-terminal");
  return AgentListRowSchema.parse({ ...row, ...change });
}

/** The recorded chat row that finished a turn. */
function chatRow(change: Partial<AgentListRow> = {}): AgentListRow {
  const [row] = recordedAgentRows("agent-list-chat");
  return AgentListRowSchema.parse({ ...row, ...change });
}

/** The recorded `worktree ps` details, for the terminal row's pane and session. */
function liveDetails(change: Record<string, unknown> = {}): WorktreeAgentDetails {
  const row = terminalRow();
  const recorded = { ...recordedPsAgentRow(), paneKey: row.paneKey, orcaSessionId: SESSION_ID };
  return WorktreeAgentDetailsSchema.parse({ ...recorded, ...change });
}

describe("buildInventoryEntry", () => {
  it("reports a named terminal agent in a live terminal by session, with its handle", () => {
    const entry = buildInventoryEntry(ALPHA, terminalRow(), liveDetails());

    expect(entry.record).toEqual({
      target: ALPHA,
      reference: `s.${SESSION_ID}`,
      kind: "terminal",
      agentType: "claude",
      state: "done",
      orcaState: "done",
      hostsLiveAgent: true,
      hasConversation: true,
      worktreeId: terminalRow().worktreeId,
      workspace: "listed-00000001",
      repository: "project",
      title: null,
      lastMessage: null,
      updatedAt: RECORDED_EPOCH_MS,
      stateStartedAt: RECORDED_EPOCH_MS,
    });
    expect(entry.selectors).toEqual({ orcaSessionId: SESSION_ID, terminalHandle: HANDLE });
  });

  it("reports a terminal agent Orca has not named by its terminal handle", () => {
    const row = terminalRow({ orcaSessionId: null });

    const entry = buildInventoryEntry(ALPHA, row, liveDetails({ orcaSessionId: null }));

    expect(entry.record).toMatchObject({
      reference: `t.${HANDLE}`,
      hostsLiveAgent: true,
      hasConversation: false,
    });
    expect(entry.selectors).toEqual({ terminalHandle: HANDLE });
  });

  it("gives no reference to an unnamed terminal agent without details, and never calls it live", () => {
    const entry = buildInventoryEntry(ALPHA, terminalRow({ orcaSessionId: null }), undefined);

    expect(entry.record).not.toHaveProperty("reference");
    expect(entry.record).not.toHaveProperty("stateStartedAt");
    expect(entry.record.hostsLiveAgent).toBe(false);
    expect(entry.selectors).toEqual({});
  });

  it("keeps no handle for a terminal that is not connected", () => {
    const { hasLivePty: _live, ...details } = liveDetails();

    const entry = buildInventoryEntry(ALPHA, terminalRow(), details);

    expect(entry.record.hostsLiveAgent).toBe(false);
    expect(entry.selectors).toEqual({ orcaSessionId: SESSION_ID });
  });

  it.each([
    ["a chat address", `orca_session_id:${SESSION_ID}`],
    ["a flag", "--environment=other"],
    ["no address", undefined],
  ])("keeps no handle when the address is %s", (_label, address) => {
    const details = { ...liveDetails(), address };

    const entry = buildInventoryEntry(ALPHA, terminalRow(), details);

    expect(entry.selectors).toEqual({ orcaSessionId: SESSION_ID });
    expect(entry.record.hostsLiveAgent).toBe(false);
  });

  it("keeps no session id that is not in its strict shape, and so gives no reference", () => {
    const entry = buildInventoryEntry(ALPHA, terminalRow({ orcaSessionId: "--flag-like-id" }), {
      paneKey: "x",
    });

    expect(entry.record).not.toHaveProperty("reference");
    expect(entry.record.hasConversation).toBe(false);
  });

  it("reports a listed chat as live, by session, with its title and last message", () => {
    const entry = buildInventoryEntry(ALPHA, chatRow(), undefined);

    expect(entry.record).toMatchObject({
      reference: `s.${recordedUuid(2)}`,
      kind: "chat",
      hostsLiveAgent: true,
      hasConversation: true,
      title: "hello chat",
      lastMessage: "Stub reply: hello chat",
    });
    expect(entry.selectors).toEqual({ orcaSessionId: recordedUuid(2) });
  });

  it("never gives a chat a terminal handle", () => {
    const entry = buildInventoryEntry(ALPHA, chatRow(), {
      paneKey: "x",
      hasLivePty: true,
      address: HANDLE,
    });

    expect(entry.selectors).not.toHaveProperty("terminalHandle");
  });

  it("reports an agent of an unknown kind as not live, with an unknown state", () => {
    const entry = buildInventoryEntry(
      ALPHA,
      terminalRow({ kind: "browser", state: "sleeping" }),
      liveDetails(),
    );

    expect(entry.record).toMatchObject({
      kind: "unknown",
      state: "unknown",
      orcaState: "sleeping",
      hostsLiveAgent: false,
    });
    expect(entry.selectors).not.toHaveProperty("terminalHandle");
  });

  it("says what a terminal agent waits for, from its terminal status", () => {
    const details = liveDetails({ programStatus: { state: "blocked", kind: "permission" } });

    const entry = buildInventoryEntry(ALPHA, terminalRow({ state: "waiting" }), details);

    expect(entry.record).toMatchObject({
      state: "waiting_for_user",
      orcaState: "waiting",
      blockedOn: "permission",
    });
  });

  it("says how a done agent's last turn went", () => {
    const details = liveDetails({ mainAgent: { state: "done", outcome: "failure" } });

    const entry = buildInventoryEntry(ALPHA, terminalRow(), details);

    expect(entry.record.lastTurnOutcome).toBe("failure");
  });

  it("cuts a long last message, title and workspace, and leaves out a missing repository", () => {
    const { repo: _repo, ...row } = chatRow({
      lastAssistantMessage: "m".repeat(MAX_LAST_MESSAGE_LENGTH + 5),
      title: "t".repeat(MAX_NAME_LENGTH + 5),
      workspace: "w".repeat(MAX_NAME_LENGTH + 5),
    });

    const { record } = buildInventoryEntry(ALPHA, row, undefined);

    expect(record.lastMessage).toHaveLength(MAX_LAST_MESSAGE_LENGTH);
    expect(record.title).toHaveLength(MAX_NAME_LENGTH);
    expect(record.workspace).toHaveLength(MAX_NAME_LENGTH);
    expect(record).not.toHaveProperty("repository");
  });
});

describe("describesSameAgent", () => {
  const row = terminalRow();

  it("matches details naming the same conversation, or none (an older host)", () => {
    expect(describesSameAgent(row, { paneKey: row.paneKey, orcaSessionId: SESSION_ID })).toBe(true);
    expect(describesSameAgent(row, { paneKey: row.paneKey })).toBe(true);
  });

  it("refuses details naming another conversation in the same pane, or none yet", () => {
    expect(describesSameAgent(row, { paneKey: row.paneKey, orcaSessionId: recordedUuid(99) })).toBe(
      false,
    );
    expect(describesSameAgent(row, { paneKey: row.paneKey, orcaSessionId: null })).toBe(false);
  });
});

describe("cutText", () => {
  it("keeps text within the length", () => {
    expect(cutText("short", 5)).toBe("short");
  });

  it("cuts longer text to the length", () => {
    expect(cutText("abcdef", 4)).toBe("abcd");
  });

  it("never splits a surrogate pair", () => {
    expect(cutText("ab😀cd", 3)).toBe("ab");
  });
});
