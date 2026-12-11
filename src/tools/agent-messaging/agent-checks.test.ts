import { describe, expect, it } from "vitest";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import { ToolError } from "../_shared/tool-error.js";
import {
  requireChatSessionId,
  requireLiveTerminalHandle,
  toAgentStateOutput,
} from "./agent-checks.js";

/** A resolved agent of a kind, with the selectors given. */
function resolvedAgent(
  kind: "chat" | "terminal",
  selectors: ResolvedAgent["selectors"],
): ResolvedAgent {
  return {
    agent: {
      target: "alpha",
      kind,
      state: "done",
      orcaState: "done",
      hostsLiveAgent: kind === "terminal",
      hasConversation: true,
      worktreeId: "repo::/path/to/data",
      updatedAt: 0,
    },
    selectors,
  } as ResolvedAgent;
}

describe("requireChatSessionId", () => {
  it("gives a chat's session id", () => {
    expect(requireChatSessionId(resolvedAgent("chat", { orcaSessionId: "session-1" }))).toBe(
      "session-1",
    );
  });

  it("refuses a chat Orca lists without one, sending nothing", () => {
    const error = (() => {
      try {
        requireChatSessionId(resolvedAgent("chat", {}));
      } catch (caught) {
        return caught;
      }
    })();

    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).details).toMatchObject({ code: "not_supported", effect: "none" });
  });
});

describe("requireLiveTerminalHandle", () => {
  it("refuses a chat, which has no terminal", () => {
    expect(() =>
      requireLiveTerminalHandle(resolvedAgent("chat", { orcaSessionId: "session-1" })),
    ).toThrow(ToolError);
  });
});

describe("toAgentStateOutput", () => {
  it("leaves out what Orca does not report", () => {
    expect(toAgentStateOutput(resolvedAgent("chat", {}))).toEqual({
      state: "done",
      orcaState: "done",
      updatedAt: 0,
    });
  });
});
