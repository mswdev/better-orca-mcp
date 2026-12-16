import { afterEach, describe, expect, it } from "vitest";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import type { BackendRequest } from "../backend/request.js";
import { getClassificationLookup } from "../catalog/classification-lookup.js";
import { AllowedTargetRegistry } from "../policy/access/allowed-target-registry.js";
import { createPolicyConfig, isTargetAllowed } from "../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../policy/engine/policy-gate.js";
import { TIERS, type Tier } from "../policy/tier.js";
import {
  agentListAnswer,
  loadRecordedResult,
  worktreePsAnswer,
} from "../test-support/agents/recorded-answers.js";
import { matchingPsRow, RECORDED_TERMINAL_ROW } from "../test-support/gate/agent-gate.js";
import { FakeBackend, FakeTargetRegistry, pairedTarget } from "../test-support/gate/gate-fakes.js";
import { connectToolClient, errorOf, type ToolClient } from "../test-support/gate/tool-client.js";
import { ORCA_AGENT_LIST_TOOL } from "./agents/orca-agent-list.js";
import { ORCA_AGENT_READ_TOOL } from "./agents/orca-agent-read.js";
import { ORCA_FLEET_STATUS_TOOL } from "./agents/orca-fleet-status.js";
import { ORCA_SESSION_SEARCH_TOOL } from "./sessions/orca-session-search.js";

/**
 * The four agent read tools through the real policy gate: every one is a read, allowed at every
 * tier, and a target outside the operator's allow-list is refused exactly as an unknown one.
 */

const ALL = new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("hidden-prod")]);
const SESSION_ID = String(RECORDED_TERMINAL_ROW.orcaSessionId);
const TOOLS = [
  ORCA_FLEET_STATUS_TOOL,
  ORCA_AGENT_LIST_TOOL,
  ORCA_AGENT_READ_TOOL,
  ORCA_SESSION_SEARCH_TOOL,
];
/** Each tool's arguments for one call on a target. */
const CALLS: readonly { name: string; args: (target: string) => Record<string, unknown> }[] = [
  { name: "orca_fleet_status", args: (target) => ({ target }) },
  { name: "orca_agent_list", args: (target) => ({ target }) },
  { name: "orca_agent_read", args: (target) => ({ target, agent: `s.${SESSION_ID}` }) },
  {
    name: "orca_agent_read",
    args: (target) => ({ target, agent: `s.${SESSION_ID}`, mode: "screen" }),
  },
  { name: "orca_session_search", args: (target) => ({ target, query: "probe" }) },
];
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** Orca's recorded answer to each command the tools run. */
function recordedAnswer(request: BackendRequest): unknown {
  switch (request.operation.name) {
    case "agent list":
      return agentListAnswer([RECORDED_TERMINAL_ROW]);
    case "worktree ps":
      return worktreePsAnswer([matchingPsRow()]);
    case "agent read":
      return loadRecordedResult("agent-read-transcript");
    case "terminal read":
      return { terminal: { status: "running", tail: ["$"], truncated: false, source: "screen" } };
    default:
      return loadRecordedResult("search-first-page");
  }
}

/** A client of the four tools at a tier, through the real gate, allowing only `alpha`. */
async function connectAt(tier: Tier): Promise<{ connection: ToolClient; backend: FakeBackend }> {
  const backend = new FakeBackend(recordedAnswer);
  const config = createPolicyConfig({
    ORCA_MCP_TIER: tier,
    ORCA_MCP_TARGETS: ["alpha"],
    ORCA_MCP_DENY: undefined,
  });
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config,
    router: backend,
    audit: { record: async () => undefined },
  });
  const targets = new AllowedTargetRegistry(ALL, (name) => isTargetAllowed(config, name));
  const connection = await connectToolClient({ tools: TOOLS, gate, targets, tier });
  opened.push(connection);
  return { connection, backend };
}

describe.each(TIERS)("the agent read tools at %s", (tier) => {
  it.each(CALLS)("allow $name", async ({ name, args }) => {
    const { connection, backend } = await connectAt(tier);
    const named = args("alpha");

    const result = await connection.client.callTool({ name, arguments: named });

    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    expect(backend.requests.length).toBeGreaterThan(0);
    if (named.mode === "screen") {
      expect(backend.requests.at(-1)?.operation.name).toBe("terminal read");
    }
  });

  it.each(CALLS)(
    "refuse $name on a target outside the allow-list as an unknown one",
    async ({ name, args }) => {
      const { connection, backend } = await connectAt(tier);

      const hidden = await connection.client.callTool({ name, arguments: args("hidden-prod") });
      const missing = await connection.client.callTool({ name, arguments: args("nobody") });

      expect(errorOf(hidden)).toEqual({
        code: "unknown_target",
        message: "Unknown target. Targets available to this client: alpha.",
      });
      expect(errorOf(missing)).toEqual(errorOf(hidden));
      expect(backend.requests).toEqual([]);
    },
  );
});
