import { z } from "zod";
import { MAX_TARGET_NAME_LENGTH } from "../../fleet/target.js";
import { authorizeGated } from "../../policy/access/gated-authorization.js";
import {
  AGENT_ID_PATTERN,
  EFFORT_PATTERN,
  MODEL_ID_PATTERN,
  WORKTREE_ID_PATTERN,
  WORKTREE_NAME_PATTERN,
  wholeValuePattern,
} from "../../policy/access/operations/flag-patterns.js";
import {
  AGENT_LAUNCH_OPERATION,
  WORKTREE_CREATE_OPERATION,
} from "../../policy/access/operations/launch/agent-launch.js";
import { resolveTarget } from "../../policy/access/target-resolution.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { toolErrorFromActionRefusal } from "../_shared/action-errors.js";
import { clientTextSchema } from "../_shared/client-text.js";
import { type PollTiming, REAL_POLL_TIMING } from "../_shared/deadline.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import type { ToolRegistration } from "../_shared/tool-context.js";
import { ToolError } from "../_shared/tool-error.js";
import { runPreChecks } from "./work-start-checks.js";
import { launchAndReport } from "./work-start-launch.js";
import { type Placement, type WorkStartOutput, WorkStartOutputSchema } from "./work-start-plan.js";

/** The tool's name. */
export const ORCA_WORK_START_TOOL_NAME = "orca_work_start";
/** The longest first prompt, in UTF-8 bytes. */
export const MAX_PROMPT_BYTES = 16_384;
/** The longest repository id or name accepted. */
export const MAX_REPOSITORY_LENGTH = 256;
/** The longest worktree id accepted: a repository id, `::` and a path. */
export const MAX_WORKTREE_ID_LENGTH = 4300;

const InputSchema = z.strictObject({
  target: z
    .string()
    .min(1)
    .max(MAX_TARGET_NAME_LENGTH)
    .describe("A target name from orca_targets."),
  repository: z
    .string()
    .min(1)
    .max(MAX_REPOSITORY_LENGTH)
    .describe("The repository: its id or its exact name, as orca_worktree_list shows them."),
  newWorktreeName: z
    .string()
    .regex(wholeValuePattern(WORKTREE_NAME_PATTERN))
    .optional()
    .describe(
      "Make a new worktree with this name: letters, digits, `.`, `_` and `-`, at most 64. Give this or existingWorktree.",
    ),
  existingWorktree: z
    .string()
    .max(MAX_WORKTREE_ID_LENGTH)
    .regex(wholeValuePattern(WORKTREE_ID_PATTERN))
    .optional()
    .describe(
      "Start the agent in this existing worktree: its worktreeId from orca_worktree_list. Give this or newWorktreeName.",
    ),
  agent: z
    .string()
    .regex(wholeValuePattern(AGENT_ID_PATTERN))
    .describe(
      "The agent CLI, for example `claude` or `codex`; it must be installed on the target.",
    ),
  surface: z
    .enum(["chat", "terminal"])
    .describe("An Orca chat, or the agent's own interface in a terminal."),
  prompt: clientTextSchema({ maxBytes: MAX_PROMPT_BYTES, allowLineBreaks: true })
    .optional()
    .describe(
      `The first prompt, at most ${MAX_PROMPT_BYTES} bytes. Without one, a chat cannot be found by the agent tools until it has a turn.`,
    ),
  model: z
    .string()
    .regex(wholeValuePattern(MODEL_ID_PATTERN))
    .optional()
    .describe("A model id the agent offers on the target."),
  effort: z
    .string()
    .regex(wholeValuePattern(EFFORT_PATTERN))
    .optional()
    .describe("A reasoning effort the model offers; needs model."),
  runSetupScripts: z
    .boolean()
    .optional()
    .describe(
      "For a new worktree: run the repository's setup scripts (true, the default) or skip them (false).",
    ),
});

type Input = z.infer<typeof InputSchema>;

const DESCRIPTION = [
  "Start a coding agent in Orca on a target: in a new git worktree of a repository, or in an existing worktree.",
  "Checks first that the repository, the worktree, the agent and the model exist; no worktree is created and no agent launched when a check fails. Checking a model may start the agent's CLI on the target to list its models.",
  "WARNING: the agent runs without asking permission by default, so it can change files and run commands on the target.",
  "A new worktree runs the repository's setup scripts unless runSetupScripts is false.",
  "The result says what exists: the worktree, the agent's reference (pass it to orca_agent_send and orca_agent_wait), the surface Orca started and Orca's launch receipt.",
  "If the launch fails or Orca cannot confirm it, one look reports what exists; a created worktree is kept and reported.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * Builds `orca_work_start` with a given clock and timer, so tests can count the reads that look
 * for a new terminal agent's reference without waiting.
 *
 * @param timing - The deadline factory and the pause.
 * @returns The tool's registration.
 */
export function createWorkStartTool(timing: PollTiming): ToolRegistration {
  return defineTool<Input, WorkStartOutput>({
    name: ORCA_WORK_START_TOOL_NAME,
    title: "Start an agent in Orca",
    description: DESCRIPTION,
    input: InputSchema,
    output: WorkStartOutputSchema,
    // The worst case: the agent can change and delete files without asking. Each call starts another.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    handle: (call) => startWork(call, timing),
  });
}

/** `orca_work_start`: `worktree create --agent` for a new worktree, `agent launch` for an existing one. */
export const ORCA_WORK_START_TOOL = createWorkStartTool(REAL_POLL_TIMING);

/**
 * Order: check the arguments; authorize the launch's operation (no backend call); the checks
 * (repository, worktree and agent, which only read; then the model, which may start the agent's
 * CLI on the target to list its models); the one call that launches; then the agent's reference,
 * or one look at what exists after a failure.
 */
async function startWork(call: ToolCall<Input>, timing: PollTiming): Promise<WorkStartOutput> {
  const { input, caller } = call;
  const placement = readPlacement(input);
  const target = await resolveTarget(call.dependencies.targets, input.target);
  const operation = placement.kind === "new" ? WORKTREE_CREATE_OPERATION : AGENT_LAUNCH_OPERATION;
  const authorization = await authorizeGated(caller, { target, operation });
  if (authorization.status !== "allowed") {
    throw toolErrorFromActionRefusal(authorization);
  }
  const options = {
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.effort === undefined ? {} : { effort: input.effort }),
  };
  const request = { caller, target, placement, agent: input.agent, ...options };
  const findings = await runPreChecks({ ...request, repository: input.repository });
  const plan = { ...request, repository: findings.repository, surface: input.surface, timing };
  return launchAndReport(plan, findings);
}

/** A new worktree or an existing one, never both; effort only with a model. */
function readPlacement(input: Input): Placement {
  if (input.effort !== undefined && input.model === undefined) {
    throw invalid("effort needs model.");
  }
  if (input.newWorktreeName !== undefined && input.existingWorktree === undefined) {
    return {
      kind: "new",
      name: input.newWorktreeName,
      runSetupScripts: input.runSetupScripts ?? true,
    };
  }
  if (input.existingWorktree === undefined || input.newWorktreeName !== undefined) {
    throw invalid("Give exactly one of newWorktreeName and existingWorktree.");
  }
  if (input.runSetupScripts !== undefined) {
    throw invalid(
      "runSetupScripts is for a new worktree; an existing worktree's setup has already run.",
    );
  }
  return { kind: "existing", worktreeId: input.existingWorktree };
}

/** An argument error; nothing was created or started. */
function invalid(message: string): ToolError {
  return new ToolError({
    code: "invalid_arguments",
    message: `${message} Nothing was created or started.`,
    retryable: false,
    effect: "none",
  });
}
