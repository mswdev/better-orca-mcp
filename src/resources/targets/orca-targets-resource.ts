/**
 * `orca://targets`: the targets this client may name, with each one's kind and health. It is
 * the answer `orca_targets` gives with its defaults, item for item and message for message, in
 * one body: a resource takes no arguments, so it does not page. Health checks pass the policy
 * gate as this resource, so a client whose tier may not run `status` sees `healthNotChecked`
 * with the gate's words, as the tool shows them; a target this server never asked, for want of a
 * free Orca CLI process slot, sees it with the reason `not_asked`.
 */
import { fanOutTargetsFor } from "../../config/cli-processes.js";
import { loadOrcaPin } from "../../config/orca-pin.js";
import type { Target } from "../../fleet/target.js";
import type { TargetHealth, TargetHealthError } from "../../fleet/target-health.js";
import { isHealthy } from "../../fleet/target-health-check.js";
import {
  checkTargetHealth,
  type TargetHealthCheck,
} from "../../policy/access/operations/target-health.js";
import { listVisibleTargets } from "../../policy/access/target-resolution.js";
import {
  type ErrorText,
  toErrorText,
  UNTRUSTED_CONTENT_NOTE,
} from "../../policy/access/untrusted-text.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";

/** The resource's URI. */
export const ORCA_TARGETS_RESOURCE_URI = "orca://targets";
/** The most targets one read lists and checks: the largest page `orca_targets` gives. */
export const MAX_RESOURCE_TARGETS = 100;

/** One target's health, in `orca_targets`' words. */
interface TargetHealthItem {
  readonly healthy: boolean;
  readonly reachable: boolean;
  readonly authenticated: boolean;
  readonly protocolCompatible?: boolean;
  readonly orcaVersion?: string;
  readonly newerThanPinnedRelease?: boolean;
  /** This server's words for why, and the target's own explanation under `untrusted`. */
  readonly error?: { readonly code: string } & ErrorText;
}

/** One target, as `orca_targets` lists it. */
interface TargetItem {
  readonly name: string;
  readonly kind: Target["kind"];
  readonly health?: TargetHealthItem;
  readonly healthNotChecked?: { readonly reason: string; readonly message: string };
}

const DESCRIPTION = [
  "The machines (targets) this client may name, with each one's kind and health:",
  "the answer orca_targets gives with its defaults, in one body.",
  "Health says whether the target answers, accepts this server's pairing, speaks a compatible protocol, and which Orca release it runs.",
  "omittedCount counts targets left out to stay within the server's output limit; orca_targets pages through all of them.",
  "A target's own explanation of an error is under `untrusted`.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/** `orca://targets`. */
export const ORCA_TARGETS_RESOURCE = defineResource({
  name: "orca-targets",
  uri: ORCA_TARGETS_RESOURCE_URI,
  title: "Orca targets",
  description: DESCRIPTION,
  read: readTargets,
});

/** Lists the caller's targets and checks the health of the first {@link MAX_RESOURCE_TARGETS}. */
async function readTargets({
  dependencies,
  caller,
}: ResourceRead): Promise<Record<string, unknown>> {
  const targets = await listVisibleTargets(dependencies.targets);
  const listed = targets.slice(0, MAX_RESOURCE_TARGETS);
  const pinnedOrcaVersion = loadOrcaPin().version;
  const checks = await checkTargetHealth(caller, {
    targets: listed,
    timeoutMs: dependencies.env.ORCA_MCP_TARGET_TIMEOUT_MS,
    pinnedVersion: pinnedOrcaVersion,
    concurrency: fanOutTargetsFor(dependencies.env.ORCA_MCP_CLI_PROCESSES, 1),
  });
  const beyondLimit = targets.length - listed.length;
  return fitItems({
    items: toItems(listed, checks),
    limitBytes: dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    render: (items, omittedCount) => ({
      targets: items,
      pinnedOrcaVersion,
      ...omittedField(omittedCount + beyondLimit),
    }),
  });
}

/** `omittedCount`, only when something was left out. */
function omittedField(omittedCount: number): { omittedCount?: number } {
  return omittedCount === 0 ? {} : { omittedCount };
}

/** Each target as `orca_targets` reports it: its name, kind, and its health or why it was not checked. */
function toItems(targets: readonly Target[], checks: readonly TargetHealthCheck[]): TargetItem[] {
  const healthFields = new Map(checks.map((check) => [check.target, toHealthFields(check)]));
  // Every listed target has a check; spreading a missing one would add nothing.
  return targets.map((target) => ({
    name: target.name,
    kind: target.kind,
    ...healthFields.get(target.name),
  }));
}

/** A check's health, or the gate's reason for not checking. */
function toHealthFields(check: TargetHealthCheck): Pick<TargetItem, "health" | "healthNotChecked"> {
  if (!check.checked) {
    return { healthNotChecked: { reason: check.reason, message: check.message } };
  }
  return { health: toHealth(check.health) };
}

/** A health report in `orca_targets`' words. */
function toHealth(health: TargetHealth): TargetHealthItem {
  return {
    healthy: isHealthy(health),
    reachable: health.reachable,
    authenticated: health.authenticated,
    ...(health.protocolCompatible === undefined
      ? {}
      : { protocolCompatible: health.protocolCompatible }),
    ...(health.orcaVersion === undefined ? {} : { orcaVersion: health.orcaVersion }),
    ...(health.catalogOlderThanRuntime === undefined
      ? {}
      : { newerThanPinnedRelease: health.catalogOlderThanRuntime }),
    ...(health.error === undefined ? {} : { error: toHealthError(health.error) }),
  };
}

/** A health error with this server's words, and the target's own explanation apart from them. */
function toHealthError(error: TargetHealthError): NonNullable<TargetHealthItem["error"]> {
  return { code: error.code, ...toErrorText(error.message, error.untrustedMessage) };
}
