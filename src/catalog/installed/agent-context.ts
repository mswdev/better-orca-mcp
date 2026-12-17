/**
 * The installed Orca CLI's own command list, `orca agent-context --json`, as this server reads it.
 *
 * At the pinned commit the CLI prints the schema itself, not Orca's `{ ok, result }` envelope
 * (`INTROSPECTION_HANDLERS` in `src/cli/discovery/agent-context-handlers.ts`), built from its
 * command specs without hidden ones (`buildAgentContext` in `src/cli/discovery/agent-context.ts`).
 * Every field read here is text from outside this server: names are checked before use, and
 * nothing read here ever reaches the policy gate.
 */
import { z } from "zod";

/** The `agent-context` schema version this server reads. */
export const AGENT_CONTEXT_SCHEMA_VERSION = 1;

/** The fields of one listed command this server reads; others are dropped while parsing. */
const AgentContextCommandSchema = z.object({
  command: z.string(),
  aliases: z.array(z.array(z.string())),
  summary: z.string(),
});

/** The fields of `agent-context --json` this server reads; others are dropped while parsing. */
const AgentContextSchema = z.object({
  schemaVersion: z.literal(AGENT_CONTEXT_SCHEMA_VERSION),
  commands: z.array(AgentContextCommandSchema),
});

/** The installed CLI's command list, reduced to the fields this server reads. */
export type AgentContext = z.infer<typeof AgentContextSchema>;

/** One command of the installed CLI's list, as printed: nothing in it is checked yet. */
export type AgentContextCommand = AgentContext["commands"][number];

/**
 * Why the installed CLI's list could not be read, in this server's own terms:
 * - `no_cli`: the CLI could not be started;
 * - `not_started`: no process slot came in time, so nothing ran;
 * - `timed_out`: it did not finish in time and was stopped;
 * - `too_large`: it printed more than this server reads, and was stopped;
 * - `failed`: it exited with an error, or the run failed some other way;
 * - `not_json`: what it printed is not JSON;
 * - `wrong_schema`: it is JSON, but not `agent-context` schema version 1.
 */
export const INSTALLED_LIST_PROBLEMS = [
  "no_cli",
  "not_started",
  "timed_out",
  "too_large",
  "failed",
  "not_json",
  "wrong_schema",
] as const;

/** One of {@link INSTALLED_LIST_PROBLEMS}. */
export type InstalledListProblem = (typeof INSTALLED_LIST_PROBLEMS)[number];

/** One reading of the installed CLI's list: the list, or why there is none. */
export type AgentContextReading =
  | { readonly status: "read"; readonly context: AgentContext }
  | { readonly status: "failed"; readonly problem: InstalledListProblem };

/**
 * Reads `agent-context --json` output that has been parsed from JSON, keeping only the fields this
 * server reads, so the rest of a large answer is not held.
 *
 * @param value - The parsed output.
 * @returns The command list, or `undefined` when it is not `agent-context` schema version 1.
 * @example parseAgentContext({ schemaVersion: 2, commands: [] }) // undefined
 */
export function parseAgentContext(value: unknown): AgentContext | undefined {
  const parsed = AgentContextSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
