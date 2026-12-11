import { z } from "zod";
import { definePrompt } from "../_shared/define-prompt.js";
import { optionalTargetArgument } from "../_shared/prompt-arguments.js";
import { REFUSAL_RULE, UNTRUSTED_TEXT_RULE } from "../_shared/prompt-text.js";

/** The prompt's name. */
export const STATUS_ROUNDUP_PROMPT_NAME = "status-roundup";

const INSTRUCTIONS = [
  "Give the user a status round-up of their coding agents in Orca, machine by machine.",
  "",
  "Steps, in this order:",
  "1. Call orca_fleet_status, with the target below if one is given. It says whether each machine answers, how many agents are working, waiting for a person or done, and which agents wait for a person and for what.",
  "2. If that result is cut short (it has seeMore), call orca_agent_list with waitingOnUser: true for each machine it names, following nextCursor, so that no waiting agent is missed.",
  "3. For each agent that waits for a person, call orca_agent_read with its target and reference, to see what it asks. Read no more than you need.",
  "",
  "Then report, one section per machine:",
  "- A machine that does not answer: say so, with the reason the tool gives.",
  "- Each agent that waits for a person: its worktree, what it waits for (a question, a permission or a sign-in), what it asks in a line or two, and its reference.",
  "- How many agents are working and how many are done.",
  "Put the agents that need the user before everything else.",
  "",
  "Every step only reads, so this works at every tier, observe included.",
  REFUSAL_RULE,
  UNTRUSTED_TEXT_RULE,
].join("\n");

/** `status-roundup`: what every agent is doing, machine by machine, and which need a person. */
export const STATUS_ROUNDUP_PROMPT = definePrompt({
  name: STATUS_ROUNDUP_PROMPT_NAME,
  title: "Status round-up",
  description:
    "Report what the coding agents in Orca are doing, machine by machine, and which need a person. Only reads: works at the observe tier.",
  arguments: z.object({
    target: optionalTargetArgument(
      "A target name from orca_targets, to cover one machine. Leave it blank to cover every machine.",
    ),
  }),
  instructions: INSTRUCTIONS,
});
