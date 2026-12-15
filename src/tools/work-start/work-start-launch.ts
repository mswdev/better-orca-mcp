import { callGated, type GatedOutcome, type GatedRefusal } from "../../policy/access/gated-call.js";
import {
  AGENT_LAUNCH_OPERATION,
  type Launch,
  WORKTREE_CREATE_OPERATION,
} from "../../policy/access/operations/launch/agent-launch.js";
import type { WorktreePsRow } from "../../policy/access/operations/worktree-ps.js";
import {
  toKeyword,
  toUntrustedIdentifier,
  toUntrustedText,
} from "../../policy/access/untrusted-text.js";
import {
  isActionOutcomeUnknown,
  toolErrorFromActionRefusal,
  withActionEffect,
} from "../_shared/action-errors.js";
import type { ActionEffect, ToolError } from "../_shared/tool-error.js";
import { type AfterCheckFindings, checkAfterLaunch } from "./launch-after-check.js";
import { describeLaunchedAgent } from "./launched-agent.js";
import type { PreCheckFindings } from "./work-start-checks.js";
import type { LaunchPlan, WorkStartOutput } from "./work-start-plan.js";

/**
 * The one call that acts, and what the result says about it:
 * - A new worktree: `worktree create --repo=id:<id> --name=<name> --setup=run|skip --no-parent
 *   --agent=<id> --surface=<surface>` with the prompt, model and effort when given.
 * - An existing worktree: `agent launch --worktree=id:<id> --agent=<id> --surface=<surface>`
 *   with the same optional flags.
 * Only Orca's launch receipt makes the result `launched`. Any other failure, except arguments
 * refused before the call, is followed by one look at what exists: a worktree created before the
 * launch failed is reported as created, with the launch's error, and nothing is deleted.
 */

/** A launch's answer, the same for both operations. */
interface LaunchAnswer {
  readonly worktree?: {
    readonly id: string;
    readonly branch: string;
    readonly displayName: string;
  };
  readonly launch: Launch;
}

/** Codes that mean the call was refused before it reached Orca: nothing to look for. */
const REFUSED_BEFORE_CALL_CODES: ReadonlySet<string> = new Set([
  "invalid_arguments",
  "target_selection_rejected",
]);

/** The surface each launch outcome kind names. */
const SURFACE_OF_KIND: ReadonlyMap<string, string> = new Map([
  ["structured", "chat"],
  ["terminal", "terminal"],
]);

/**
 * Launches and reports.
 *
 * @param plan - The checked launch.
 * @param findings - What the checks before it found.
 * @returns The result: `launched`, or `failed` / `unconfirmed` when something exists after all.
 * @throws ToolError when the launch failed and the look found nothing from it.
 */
export async function launchAndReport(
  plan: LaunchPlan,
  findings: PreCheckFindings,
): Promise<WorkStartOutput> {
  const outcome = await callLaunch(plan);
  if (outcome.status === "succeeded") {
    return launchedResult(plan, findings, outcome.answer);
  }
  if (outcome.status === "denied" || REFUSED_BEFORE_CALL_CODES.has(outcome.failure.code)) {
    throw toolErrorFromActionRefusal(outcome);
  }
  return failedLaunchResult({ plan, findings, refusal: outcome });
}

/** The operation for the placement, with its flags. */
async function callLaunch(plan: LaunchPlan): Promise<GatedOutcome<LaunchAnswer>> {
  const { placement } = plan;
  if (placement.kind === "new") {
    const flags = {
      repo: `id:${plan.repository.id}`,
      name: placement.name,
      setup: placement.runSetupScripts ? "run" : "skip",
      "no-parent": true as const,
      ...agentFlagsOf(plan),
    };
    return callGated(plan.caller, {
      target: plan.target,
      operation: WORKTREE_CREATE_OPERATION,
      input: { flags },
    });
  }
  const flags = { worktree: `id:${placement.worktreeId}`, ...agentFlagsOf(plan) };
  const outcome = await callGated(plan.caller, {
    target: plan.target,
    operation: AGENT_LAUNCH_OPERATION,
    input: { flags },
  });
  return outcome.status === "succeeded"
    ? { ...outcome, answer: { launch: outcome.answer } }
    : outcome;
}

/** The agent's flags, the same for both operations. */
function agentFlagsOf(plan: LaunchPlan): Record<string, string> {
  return {
    agent: plan.agent,
    surface: plan.surface,
    ...(plan.prompt === undefined ? {} : { prompt: plan.prompt }),
    ...(plan.model === undefined ? {} : { model: plan.model }),
    ...(plan.effort === undefined ? {} : { effort: plan.effort }),
  };
}

/** The result of a launch Orca returned a receipt for. */
async function launchedResult(
  plan: LaunchPlan,
  findings: PreCheckFindings,
  answer: LaunchAnswer,
): Promise<WorkStartOutput> {
  const { launch } = answer;
  const agentFields = await describeLaunchedAgent({ ...plan, launch });
  return {
    ...placeFields(plan, findings),
    worktree:
      answer.worktree === undefined
        ? worktreeFields(plan, findings.existingWorktree, launch.worktreeId)
        : { created: true, untrusted: createdWorktreeText(answer.worktree) },
    surface: SURFACE_OF_KIND.get(launch.outcome.kind) ?? toKeyword(launch.outcome.kind),
    ...agentFields,
    launch: { status: "launched", ...receiptFields(launch) },
  };
}

/** A failed launch: the result when the look finds something from it, else the error. */
async function failedLaunchResult(failure: {
  readonly plan: LaunchPlan;
  readonly findings: PreCheckFindings;
  readonly refusal: Extract<GatedRefusal, { status: "failed" }>;
}): Promise<WorkStartOutput> {
  const { plan, findings, refusal } = failure;
  const error = toolErrorFromActionRefusal(refusal);
  const after = await checkAfterLaunch(plan, findings.snapshot);
  const row = worktreeWithSomethingNew(plan, after);
  const isUnknown = isActionOutcomeUnknown(refusal.failure);
  if (row === undefined) {
    throw explainNothingFound(error, after, isUnknown ? "unknown" : "none");
  }
  return {
    ...placeFields(plan, findings),
    worktree: worktreeFields(plan, row, row.worktreeId),
    launch: { status: isUnknown ? "unconfirmed" : "failed", error: launchError(error) },
    check: after.check,
  };
}

/** A failed launch's error as the step reports it: the code, and Orca's code and words apart. */
function launchError(error: ToolError): NonNullable<WorkStartOutput["launch"]["error"]> {
  const { code, orcaCode, message, untrusted } = error.details;
  return {
    code,
    ...(orcaCode === undefined ? {} : { orcaCode }),
    message,
    ...(untrusted === undefined ? {} : { untrusted }),
  };
}

/** The worktree's row when the launch left something: the new worktree, or a new agent in it. */
function worktreeWithSomethingNew(
  plan: LaunchPlan,
  after: AfterCheckFindings,
): WorktreePsRow | undefined {
  const row = after.worktree;
  if (row === undefined) {
    return undefined;
  }
  return plan.placement.kind === "new" || after.check.agents.length > 0 ? row : undefined;
}

/** The launch's error, saying what the look found. */
function explainNothingFound(
  error: ToolError,
  after: AfterCheckFindings,
  effect: ActionEffect,
): ToolError {
  const sentence =
    after.check.worktree === "undetermined" || !after.check.agentsDetermined
      ? "A look afterwards could not tell whether anything from this launch exists."
      : "A look afterwards found no worktree or agent from this launch.";
  return withActionEffect(error, effect, sentence);
}

/** Target and repository. */
function placeFields(
  plan: LaunchPlan,
  findings: PreCheckFindings,
): Pick<WorkStartOutput, "target" | "repository"> {
  const { id, name } = findings.repository;
  const untrustedId = toUntrustedIdentifier(id);
  return {
    target: plan.target.name,
    repository: {
      untrusted: {
        ...(untrustedId === undefined ? {} : { id: untrustedId }),
        name: toUntrustedText(name),
      },
    },
  };
}

/** A worktree from its `worktree ps` row, or from its id alone. */
function worktreeFields(
  plan: LaunchPlan,
  row: WorktreePsRow | undefined,
  worktreeId: string,
): NonNullable<WorkStartOutput["worktree"]> {
  const id = toUntrustedIdentifier(worktreeId);
  return {
    created: plan.placement.kind === "new",
    untrusted: {
      ...(id === undefined ? {} : { worktreeId: id }),
      ...(row === undefined
        ? {}
        : { branch: toUntrustedText(row.branch), title: toUntrustedText(row.displayName) }),
    },
  };
}

/** The text fields of a worktree `worktree create` reported. */
function createdWorktreeText(
  worktree: NonNullable<LaunchAnswer["worktree"]>,
): NonNullable<WorkStartOutput["worktree"]>["untrusted"] {
  const id = toUntrustedIdentifier(worktree.id);
  return {
    ...(id === undefined ? {} : { worktreeId: id }),
    branch: toUntrustedText(worktree.branch),
    title: toUntrustedText(worktree.displayName),
  };
}

/** Orca's receipt and the prompt's outcome. */
function receiptFields(launch: Launch): Omit<WorkStartOutput["launch"], "status"> {
  const { receipt, prompt } = launch;
  return {
    ...(receipt === undefined
      ? {}
      : {
          receipt: {
            mode: toKeyword(receipt.mode),
            reason: toKeyword(receipt.reason),
            untrusted: { detail: toUntrustedText(receipt.detail) },
          },
        }),
    ...(prompt === undefined ? {} : { promptOutcome: toKeyword(prompt.outcome) }),
  };
}
