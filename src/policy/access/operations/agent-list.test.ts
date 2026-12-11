import { describe, expect, it } from "vitest";
import {
  agentListAnswer,
  loadRecordedResult,
  RECORDED_EPOCH_MS,
  recordedAgentRows,
  recordedUuid,
} from "../../../test-support/agents/recorded-answers.js";
import { buildCliArgs, CuratedArgumentError } from "../curated-operation.js";
import { AGENT_LIST_OPERATION, AgentListAnswerSchema, AgentListRowSchema } from "./agent-list.js";
import { isWorktreeListingComplete } from "./worktree-ps.js";

describe("the agent list answer schema", () => {
  it.each(["agent-list-terminal", "agent-list-chat", "agent-list-chat-failed"])(
    "reads the recorded answer %s, row by row",
    (name) => {
      const answer = AgentListAnswerSchema.parse(loadRecordedResult(name));

      const rows = answer.agents.map((row) => AgentListRowSchema.parse(row));

      expect(rows.length).toBeGreaterThan(0);
      expect(isWorktreeListingComplete(answer)).toBe(true);
    },
  );

  it("reads a terminal row's kind, state, pane and clock", () => {
    const [row] = recordedAgentRows("agent-list-terminal");

    expect(AgentListRowSchema.parse(row)).toMatchObject({
      orcaSessionId: recordedUuid(2),
      kind: "terminal",
      agent: "claude",
      state: "done",
      repo: "project",
      title: null,
      lastAssistantMessage: null,
      updatedAt: RECORDED_EPOCH_MS,
    });
  });

  it("keeps a kind or state word it does not know, for the inventory to judge", () => {
    const [row] = recordedAgentRows("agent-list-chat");

    const parsed = AgentListRowSchema.parse({ ...row, kind: "browser", state: "sleeping" });

    expect([parsed.kind, parsed.state]).toEqual(["browser", "sleeping"]);
  });

  it("refuses a row without its pane", () => {
    const [{ paneKey: _paneKey, ...row } = {}] = recordedAgentRows("agent-list-chat");

    expect(AgentListRowSchema.safeParse(row).success).toBe(false);
  });

  it("says a cut listing is incomplete", () => {
    const answer = AgentListAnswerSchema.parse({ ...agentListAnswer([]), truncated: true });

    expect(isWorktreeListingComplete(answer)).toBe(false);
  });
});

describe("the agent list operation", () => {
  it("is `agent list` with no arguments", () => {
    expect(buildCliArgs(AGENT_LIST_OPERATION, {})).toEqual({
      kind: "cli",
      positionals: [],
      flags: {},
    });
  });

  it.each([
    ["worktree", "active"],
    ["state", "working"],
    ["environment", "other"],
  ])("refuses --%s", (flag, value) => {
    expect(() => buildCliArgs(AGENT_LIST_OPERATION, { flags: { [flag]: value } })).toThrow(
      CuratedArgumentError,
    );
  });
});
