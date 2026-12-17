import { z } from "zod";

/**
 * The runtime capabilities this server depends on, and whether a target reports them.
 *
 * A runtime lists what it can do in its status (`capabilities` in `RuntimeStatus`,
 * `src/shared/remote-runtime/session-graph/runtime-session-contracts.ts:84` at the pinned commit,
 * filled in `src/main/runtime/hosts/runtime-status.ts:177-220`), and `orca status` passes the list
 * on, for `local` and paired targets alike (`src/cli/runtime/status/status.ts:145`,
 * `src/cli/runtime/client.ts:255`). Orca's own client checks two entries of it before calling
 * methods this server calls:
 * - `agent-session.question-answers.v1`: without it, a host's strict parameters for
 *   `agentSession.respondToQuestion` refuse `answers`, the only form this server sends
 *   (`src/renderer/src/components/native-chat/prompts/structured-agent-session-prompt-response.ts:35-48`);
 * - `agent-session.item-detail.v1`: one whole journal item from `agentSession.item`, the method this
 *   server reads a pending prompt with; both came in the same Orca change, so a host without the
 *   capability has no such method
 *   (`src/shared/agent-session/capabilities/agent-session-runtime-capabilities.ts:96-97`).
 *
 * The list is the target's text. It is read with a schema that keeps only which of these two it
 * holds: no entry of it, known or not, reaches an output, a log or an error. Nothing is refused for
 * a missing capability; it is reported, so a client knows why such a call fails.
 */

/** This server's names for the capabilities it depends on. */
export const DEPENDED_CAPABILITIES = ["question_answers", "item_detail"] as const;

/** One of {@link DEPENDED_CAPABILITIES}. */
export type DependedCapability = (typeof DEPENDED_CAPABILITIES)[number];

/** Orca's name for each, at the pinned commit. */
const ORCA_CAPABILITY_NAMES: Readonly<Record<DependedCapability, string>> = {
  question_answers: "agent-session.question-answers.v1",
  item_detail: "agent-session.item-detail.v1",
};

/**
 * The most entries of a target's list this server reads; a longer list counts as not reported.
 * Orca's whole list at the pinned commit is a few hundred entries.
 */
export const MAX_READ_CAPABILITIES = 4096;

/** Said for a target whose list is absent, or one this server does not read. */
export const CAPABILITIES_NOT_REPORTED = "not_reported" as const;

/**
 * Which depended capabilities a target lacks (empty when it has them all), or
 * {@link CAPABILITIES_NOT_REPORTED} when it gave no list this server reads, such as an older Orca
 * that sends none. Not reported never means missing.
 */
export type CapabilityReport = DependedCapability[] | typeof CAPABILITIES_NOT_REPORTED;

/** A target's list, read only for the names this server compares. */
const ReportedCapabilitiesSchema = z
  .array(z.string())
  .transform((entries) =>
    DEPENDED_CAPABILITIES.filter((name) => !entries.includes(ORCA_CAPABILITY_NAMES[name])),
  );

/**
 * Reads which depended capabilities a target's status leaves out.
 *
 * @param capabilities - `runtime.capabilities` of the target's status, as it came.
 * @returns The missing capabilities, in this server's names, or
 *   {@link CAPABILITIES_NOT_REPORTED} for anything but a list of at most
 *   {@link MAX_READ_CAPABILITIES} strings.
 */
export function readCapabilityReport(capabilities: unknown): CapabilityReport {
  // Measured before the schema reads any entry, so a long list costs nothing to refuse.
  if (!Array.isArray(capabilities) || capabilities.length > MAX_READ_CAPABILITIES) {
    return CAPABILITIES_NOT_REPORTED;
  }
  const parsed = ReportedCapabilitiesSchema.safeParse(capabilities);
  return parsed.success ? parsed.data : CAPABILITIES_NOT_REPORTED;
}
