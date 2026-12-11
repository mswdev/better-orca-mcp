import type { McpServer } from "@modelcontextprotocol/server";
import type { PromptDependencies, PromptRegistration } from "./_shared/prompt-context.js";
import { KICK_OFF_WORK_PROMPT } from "./workflows/kick-off-work.js";
import { RECALL_DECISION_PROMPT } from "./workflows/recall-decision.js";
import { STATUS_ROUNDUP_PROMPT } from "./workflows/status-roundup.js";
import { UNBLOCK_AGENTS_PROMPT } from "./workflows/unblock-agents.js";

export type { PromptDependencies, PromptRegistration } from "./_shared/prompt-context.js";

/** Every prompt, in registration order. */
export const PROMPT_REGISTRATIONS: readonly PromptRegistration[] = [
  STATUS_ROUNDUP_PROMPT,
  UNBLOCK_AGENTS_PROMPT,
  KICK_OFF_WORK_PROMPT,
  RECALL_DECISION_PROMPT,
];

/**
 * Registers prompts on a server.
 *
 * @param server - The server instance being built.
 * @param dependencies - What the prompts need.
 * @param registrations - The prompts to register; {@link PROMPT_REGISTRATIONS} outside tests.
 */
export function registerPrompts(
  server: McpServer,
  dependencies: PromptDependencies,
  registrations: readonly PromptRegistration[] = PROMPT_REGISTRATIONS,
): void {
  for (const register of registrations) {
    register(server, dependencies);
  }
}
