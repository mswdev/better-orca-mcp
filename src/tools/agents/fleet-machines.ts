import { z } from "zod";
import { healthFromFailure } from "../../fleet/target-health-check.js";
import type { AgentInventory } from "../../policy/access/agents/agent-inventory.js";
import type { AgentRecord } from "../../policy/access/agents/agent-record.js";
import {
  AGENT_STATES,
  type AgentState,
  BLOCKED_ON_VALUES,
} from "../../policy/access/agents/agent-state.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import { toKeyword } from "../../policy/access/untrusted-text.js";
import { ToolErrorDetailsSchema, toolErrorFromRefusal } from "../_shared/tool-error.js";
import {
  AgentReferenceSchema,
  MAX_LISTED_NAME_LENGTH,
  toUntrustedTextWithin,
} from "./agent-items.js";

/**
 * How `orca_fleet_status` reports one machine: its health, its agents counted by state, and the
 * agents waiting for a person with one bounded line each.
 */

/** The most waiting agents listed per machine before the size bound applies. */
export const MAX_WAITING_LISTED_PER_MACHINE = 10;
/** The longest last line returned for a waiting agent, in characters. */
export const MAX_LAST_LINE_LENGTH = 200;

/** One agent waiting for a person. */
export const WaitingAgentSchema = z.object({
  agent: AgentReferenceSchema.optional(),
  kind: z.enum(["chat", "terminal", "unknown"]),
  agentType: z.string(),
  blockedOn: z
    .enum(BLOCKED_ON_VALUES)
    .optional()
    .describe(
      "What it waits for: a `question`, a `permission`, or a `sign_in`; absent when Orca does not say.",
    ),
  untrusted: z.object({
    workspace: z.string().describe("The worktree's title in Orca."),
    title: z.string().nullable().describe("The conversation's title."),
    lastLine: z
      .string()
      .nullable()
      .describe("The last line of the agent's last message, cut short."),
  }),
});

/** Agents on a machine, by state. */
const AgentCountsSchema = z.object(
  Object.fromEntries(AGENT_STATES.map((state) => [state, z.number().int()])) as Record<
    AgentState,
    z.ZodNumber
  >,
);

/** One machine. */
export const MachineSchema = z.object({
  target: z.string(),
  reachable: z.boolean().optional().describe("The target's Orca answered."),
  authenticated: z.boolean().optional().describe("The target accepted this server's pairing."),
  error: ToolErrorDetailsSchema.optional().describe("Why the machine could not be read."),
  agentCounts: AgentCountsSchema.optional().describe("The machine's agents, by state."),
  listingComplete: z
    .boolean()
    .optional()
    .describe("Orca counted every agent; false when it cut its listing short."),
  waitingOnUser: z
    .array(WaitingAgentSchema)
    .optional()
    .describe("The agents waiting for a person, newest change first."),
  waitingNotListed: z
    .number()
    .int()
    .optional()
    .describe("Waiting agents left out of `waitingOnUser` to keep the result small."),
});

/** One waiting agent as the tool reports it. */
export type WaitingAgent = z.infer<typeof WaitingAgentSchema>;
/** One machine as the tool reports it. */
export type Machine = z.infer<typeof MachineSchema>;

/**
 * One machine's status from its inventory outcome. Health comes from that outcome: the two
 * inventory calls answering means reachable and authenticated; a failure is read by the rules
 * `orca_targets` reads a failed status call with (`healthFromFailure`), with Orca's code, so an
 * answer this server dropped unread shows the machine answered. A refused read, and one this
 * server never started, show only their error, unless the machine answered the inventory's other
 * call: then it is reachable and authenticated, with the error of the listing that did not run.
 * No other call is made.
 *
 * @param outcome - The machine's inventory outcome, its agents already shaped by
 *   {@link toMachineAgents} in the machine's own fan-out task.
 * @returns The machine, with at most {@link MAX_WAITING_LISTED_PER_MACHINE} waiting agents listed.
 */
export function toMachine(outcome: GatedOutcome<MachineAgents>): Machine {
  const target = outcome.target;
  if (outcome.status === "succeeded") {
    return { target, reachable: true, authenticated: true, ...outcome.answer };
  }
  const { target: _target, ...error } = toolErrorFromRefusal(outcome).details;
  if (outcome.status === "denied") {
    return { target, error };
  }
  // The listing never started, but the machine answered the inventory's other call.
  if (outcome.failure.targetAnswered === true) {
    return { target, reachable: true, authenticated: true, error };
  }
  // A read this server never started (no free slot for an Orca CLI process in time) says
  // nothing about whether the machine answers.
  if (outcome.failure.serverNeverStarted === true) {
    return { target, error };
  }
  const health = healthFromFailure(target, outcome.failure);
  return { target, reachable: health.reachable, authenticated: health.authenticated, error };
}

/** The part of a machine's status that its inventory gives: counts and waiting agents. */
export type MachineAgents = Pick<
  Machine,
  "agentCounts" | "listingComplete" | "waitingOnUser" | "waitingNotListed"
>;

/**
 * The agent counts and the waiting agents of a machine that answered.
 *
 * @param inventory - The machine's agent inventory.
 * @returns Its counts by state, and at most {@link MAX_WAITING_LISTED_PER_MACHINE} waiting agents,
 *   newest first.
 */
export function toMachineAgents(inventory: AgentInventory): MachineAgents {
  const waiting = inventory.agents
    .filter((agent) => agent.state === "waiting_for_user")
    .sort((first, second) => second.updatedAt - first.updatedAt);
  const listed = waiting.slice(0, MAX_WAITING_LISTED_PER_MACHINE).map(toWaitingAgent);
  const notListed = waiting.length - listed.length;
  return {
    agentCounts: countByState(inventory.agents),
    listingComplete: inventory.isComplete,
    waitingOnUser: listed,
    ...(notListed === 0 ? {} : { waitingNotListed: notListed }),
  };
}

/** How many agents are in each state. */
function countByState(agents: readonly AgentRecord[]): Machine["agentCounts"] {
  const counts = { working: 0, waiting_for_user: 0, done: 0, unknown: 0 };
  for (const agent of agents) {
    counts[agent.state] += 1;
  }
  return counts;
}

/** One waiting agent, with the last line of its last message. */
function toWaitingAgent(record: AgentRecord): WaitingAgent {
  return {
    ...(record.reference === undefined ? {} : { agent: record.reference }),
    kind: record.kind,
    agentType: toKeyword(record.agentType),
    ...(record.blockedOn === undefined ? {} : { blockedOn: record.blockedOn }),
    untrusted: {
      workspace: toUntrustedTextWithin(record.workspace, MAX_LISTED_NAME_LENGTH),
      title:
        record.title === null ? null : toUntrustedTextWithin(record.title, MAX_LISTED_NAME_LENGTH),
      lastLine: lastLineOf(record.lastMessage),
    },
  };
}

/**
 * What ends a line of a message: CRLF, a carriage return, a line feed, or a Unicode line or
 * paragraph separator (U+2028, U+2029), which a client may also draw as a line break.
 */
const LINE_BREAKS = /\r\n|[\r\n\u2028\u2029]/;

/**
 * The last line of a message that holds anything but spaces, cut to {@link MAX_LAST_LINE_LENGTH}.
 *
 * @param message - The agent's last message.
 * @returns The line, or `null` for no message or one of only blank lines.
 */
export function lastLineOf(message: string | null): string | null {
  const lines = (message ?? "").split(LINE_BREAKS).map((each) => each.trim());
  const line = lines.filter((each) => each.length > 0).at(-1);
  return line === undefined ? null : toUntrustedTextWithin(line, MAX_LAST_LINE_LENGTH);
}
