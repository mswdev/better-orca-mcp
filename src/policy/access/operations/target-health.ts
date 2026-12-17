/**
 * Target health through the policy gate: one `orca status` call per target, fanned out, read
 * with the same health rules `doctor` uses (`fleet/target-health-check.ts`). See the developer
 * note at the top of `curated-operation.ts`.
 */

import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import type { Target, TargetName } from "../../../fleet/target.js";
import type { TargetHealth, TargetHealthError } from "../../../fleet/target-health.js";
import { healthFromFailure, healthFromStatus } from "../../../fleet/target-health-check.js";
import { POLICY_DENIAL_REASONS, type PolicyDenialReason } from "../../gate.js";
import type { CuratedOperation } from "../curated-operation.js";
import type { GatedCaller, GatedFailure, GatedOutcome } from "../gated-call.js";
import { fanOutGated } from "../gated-fan-out.js";

/**
 * `orca status`: whether a target's Orca answers, and which release it runs. Its answer is read
 * field by field by `healthFromStatus`, which reports an unreadable status itself, so the schema
 * accepts any answer.
 *
 * Orca reference (pinned commit): `getCliStatus` in `src/cli/runtime/client.ts`.
 */
export const STATUS_OPERATION: CuratedOperation<unknown> = {
  address: parseOperationAddress("cli:status"),
  positionals: [],
  flags: {},
  answer: z.unknown(),
};

/**
 * Why a check did not run although the gate allowed it: this server never started it, because no
 * slot for an Orca CLI process came in time. It sits beside the gate's denial reasons, never among
 * them: it says nothing about the caller's rights, and nothing about the target.
 */
export const NOT_ASKED_REASON = "not_asked" as const;

/** Every reason a target's health was not checked: the gate's denials, then {@link NOT_ASKED_REASON}. */
export const HEALTH_NOT_CHECKED_REASONS = [...POLICY_DENIAL_REASONS, NOT_ASKED_REASON] as const;

/** The words for a target that was not asked. */
export const NOT_ASKED_MESSAGE =
  "This server had no free slot for an Orca CLI process, so the target was not asked.";

/** One target's health, or why it was not checked. */
export type TargetHealthCheck =
  | { readonly target: TargetName; readonly checked: true; readonly health: TargetHealth }
  | {
      readonly target: TargetName;
      readonly checked: false;
      /** Why: the policy gate refused the status call, or this server never started it. */
      readonly reason: PolicyDenialReason | typeof NOT_ASKED_REASON;
      /** This server's client-safe explanation. */
      readonly message: string;
    };

/** Which targets to check and how. */
export interface TargetHealthRequest {
  readonly targets: readonly Target[];
  /** How long each target gets (`ORCA_MCP_TARGET_TIMEOUT_MS`). */
  readonly timeoutMs: number;
  /** The Orca release this server was built for (`version` in `orca-pin.json`). */
  readonly pinnedVersion: string;
  /** How many targets are checked at once (`fanOutTargetsFor`), so the checks fit the process slots. */
  readonly concurrency: number;
}

/**
 * Checks every target, `concurrency` at once, with a gated `status` call. A refused call is
 * reported as not checked, never as an unreachable target: a denial says nothing about the
 * machine. Nor does a call this server never started, which is reported as not asked.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - Targets, per-target timeout and the pinned Orca version.
 * @returns One check per target, in the order given.
 */
export async function checkTargetHealth(
  caller: GatedCaller,
  request: TargetHealthRequest,
): Promise<TargetHealthCheck[]> {
  const outcomes = await fanOutGated(caller, {
    targets: request.targets,
    operation: STATUS_OPERATION,
    timeoutMs: request.timeoutMs,
    concurrency: request.concurrency,
  });
  return outcomes.map((outcome) => toHealthCheck(outcome, request.pinnedVersion));
}

/** Reads one status outcome. */
function toHealthCheck(outcome: GatedOutcome<unknown>, pinnedVersion: string): TargetHealthCheck {
  const { target } = outcome;
  if (outcome.status === "denied") {
    return { target, checked: false, reason: outcome.reason, message: outcome.message };
  }
  if (outcome.status === "failed" && outcome.failure.serverNeverStarted === true) {
    return { target, checked: false, reason: NOT_ASKED_REASON, message: NOT_ASKED_MESSAGE };
  }
  const health =
    outcome.status === "succeeded"
      ? healthFromStatus(target, outcome.answer, pinnedVersion)
      : healthFromFailure(target, toHealthError(outcome.failure));
  return { target, checked: true, health };
}

/**
 * A failed status call as a health error: this server's words, Orca's apart from them, and Orca's
 * code, which `healthFromFailure` reads to tell an answer it dropped from a target that never
 * answered, and leaves out of the error it returns.
 */
function toHealthError(failure: GatedFailure): TargetHealthError {
  const { code, message, untrustedMessage, orcaCode } = failure;
  return {
    code,
    message,
    ...(untrustedMessage === undefined ? {} : { untrustedMessage }),
    ...(orcaCode === undefined ? {} : { orcaCode }),
  };
}
