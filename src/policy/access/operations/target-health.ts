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
import type { PolicyDenialReason } from "../../gate.js";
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

/** One target's health, or why the gate did not let the check run. */
export type TargetHealthCheck =
  | { readonly target: TargetName; readonly checked: true; readonly health: TargetHealth }
  | {
      readonly target: TargetName;
      readonly checked: false;
      /** Why the policy gate refused the status call. */
      readonly reason: PolicyDenialReason;
      /** The gate's client-safe explanation. */
      readonly message: string;
    };

/** Which targets to check and how. */
export interface TargetHealthRequest {
  readonly targets: readonly Target[];
  /** How long each target gets (`ORCA_MCP_TARGET_TIMEOUT_MS`). */
  readonly timeoutMs: number;
  /** The Orca release this server was built for (`version` in `orca-pin.json`). */
  readonly pinnedVersion: string;
}

/**
 * Checks every target at once with a gated `status` call. A refused call is reported as not
 * checked, never as an unreachable target: a denial says nothing about the machine.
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
  });
  return outcomes.map((outcome) => toHealthCheck(outcome, request.pinnedVersion));
}

/** Reads one status outcome. */
function toHealthCheck(outcome: GatedOutcome<unknown>, pinnedVersion: string): TargetHealthCheck {
  const { target } = outcome;
  if (outcome.status === "denied") {
    return { target, checked: false, reason: outcome.reason, message: outcome.message };
  }
  const health =
    outcome.status === "succeeded"
      ? healthFromStatus(target, outcome.answer, pinnedVersion)
      : healthFromFailure(target, toHealthError(outcome.failure));
  return { target, checked: true, health };
}

/** A failed status call as a health error: this server's words, and Orca's apart from them. */
function toHealthError(failure: GatedFailure): TargetHealthError {
  const { code, message, untrustedMessage } = failure;
  return { code, message, ...(untrustedMessage === undefined ? {} : { untrustedMessage }) };
}
