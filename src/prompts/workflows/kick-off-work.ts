import { z } from "zod";
import { definePrompt } from "../_shared/define-prompt.js";
import {
  optionalTargetArgument,
  optionalWordsArgument,
  requiredWordsArgument,
} from "../_shared/prompt-arguments.js";
import { REFUSAL_RULE, UNTRUSTED_TEXT_RULE } from "../_shared/prompt-text.js";

/** The prompt's name. */
export const KICK_OFF_WORK_PROMPT_NAME = "kick-off-work";

/** The most bytes of the task: the most `orca_work_start` takes as an agent's first prompt. */
export const MAX_TASK_BYTES = 16_384;
/** The most bytes of the repository's id or name: the most `orca_work_start` takes. */
export const MAX_REPOSITORY_BYTES = 256;

const INSTRUCTIONS = [
  "Start new work for the user: a coding agent in a new git worktree in Orca, working on the task below.",
  "",
  "Steps, in this order:",
  "1. If no target is given below, call orca_targets and ask the user which machine to use. Do not pick one yourself.",
  "2. Call orca_worktree_list on that target, to find the repository (by its id or exact name; if none is given below, ask the user which one) and to see the worktree names already in use.",
  "3. Propose the following, and wait for the user's go-ahead:",
  "   - the repository;",
  "   - a new worktree name made from the task: letters, digits, `.`, `_` and `-`, at most 64, not already in use;",
  "   - the agent CLI (for example claude or codex) and the surface (chat or terminal): ask the user for both, never guess;",
  "   - whether to run the repository's setup scripts.",
  "   Say plainly that the agent runs without asking permission by default, so it can change files and run commands on that machine, and that setup scripts run unless the user says not to.",
  "4. After the go-ahead, call orca_work_start once, with the target, the repository, newWorktreeName, agent, surface and runSetupScripts as agreed, and the task below, exactly as given, as prompt.",
  "5. Report the worktree and the agent's reference. If launch.status is failed or unconfirmed, report what the result's check found, and do not call orca_work_start again without asking the user: the worktree may already exist.",
  "6. If the result gave a reference, call orca_agent_read once with the target and reference, to show the user that the agent has started.",
  "",
  "Listing targets and worktrees and reading work at every tier. orca_work_start creates a worktree and starts an agent, so it needs the full-confirm or full tier: at observe or message it is refused.",
  REFUSAL_RULE,
  UNTRUSTED_TEXT_RULE,
].join("\n");

/** `kick-off-work`: start a coding agent on a task in a new worktree, after the user's go-ahead. */
export const KICK_OFF_WORK_PROMPT = definePrompt({
  name: KICK_OFF_WORK_PROMPT_NAME,
  title: "Kick off work",
  description:
    "Start a coding agent on a task in a new git worktree in Orca, after agreeing the repository, worktree name, agent and surface with the user. Needs the full-confirm or full tier to start the agent.",
  arguments: z.object({
    task: requiredWordsArgument(
      { maxBytes: MAX_TASK_BYTES, allowLineBreaks: true },
      "What the agent should do. It becomes the agent's first prompt, exactly as written.",
    ),
    repository: optionalWordsArgument(
      { maxBytes: MAX_REPOSITORY_BYTES, allowLineBreaks: false },
      "The repository's id or exact name, as orca_worktree_list shows it. Leave it blank to be asked.",
    ),
    target: optionalTargetArgument(
      "A target name from orca_targets: the machine to work on. Leave it blank to be asked.",
    ),
  }),
  instructions: INSTRUCTIONS,
});
