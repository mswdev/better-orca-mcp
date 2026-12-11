import {
  DEFAULT_ORCA_BACKEND_ERROR_MESSAGES,
  isOrcaBackendError,
  type OrcaBackendErrorCode,
} from "../../backend/errors.js";
import type { Target, TargetName } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";

/**
 * Turns the target names a caller sends into `Target`s, through the registry the caller was
 * given (the allow-list-filtered one, `AllowedTargetRegistry`). Tools never build a `Target`
 * themselves: a target comes from here, and only the backend turns it into a route.
 */

/** The most target names an "unknown target" message lists. */
export const MAX_NAMED_TARGETS = 10;

/**
 * The caller named a target it may not use. The same error covers a name no target has and a
 * target outside the operator's allow-list, and its message never says which: it lists only the
 * names the caller may use.
 */
export class UnknownTargetError extends Error {
  /** The stable code tools report. */
  readonly code = "unknown_target";

  /**
   * @param availableTargets - The names the caller may use, in the registry's order.
   */
  constructor(readonly availableTargets: readonly TargetName[]) {
    super(describeAvailableTargets(availableTargets));
    this.name = "UnknownTargetError";
  }
}

/** The targets could not be listed at all, for example because Orca's CLI is missing or failed. */
export class TargetListingError extends Error {
  /**
   * @param code - The backend's error code when a backend error caused it, else `internal`.
   * @param message - Client-safe: the backend's own message, or the standard sentence.
   */
  constructor(
    readonly code: OrcaBackendErrorCode,
    message: string,
  ) {
    super(`The targets could not be listed. ${message}`);
    this.name = "TargetListingError";
  }
}

/**
 * Lists the targets a caller may use.
 *
 * @param registry - The caller's (filtered) registry.
 * @returns The targets, `local` first when present, then by name.
 * @throws TargetListingError when the registry cannot list them.
 */
export async function listVisibleTargets(registry: TargetRegistry): Promise<readonly Target[]> {
  try {
    return await registry.list();
  } catch (error) {
    throw toListingError(error);
  }
}

/**
 * Resolves one target name.
 *
 * @param registry - The caller's (filtered) registry.
 * @param name - The name the caller sent, as is.
 * @returns The target.
 * @throws UnknownTargetError when the caller may not use a target of that name;
 *   TargetListingError when the targets cannot be listed.
 */
export async function resolveTarget(registry: TargetRegistry, name: string): Promise<Target> {
  const targets = await listVisibleTargets(registry);
  const target = targets.find((candidate) => candidate.name === name);
  if (target === undefined) {
    throw new UnknownTargetError(targets.map((candidate) => candidate.name));
  }
  return target;
}

/**
 * Resolves an optional target name: the named target alone, or every target the caller may use.
 *
 * @param registry - The caller's (filtered) registry.
 * @param name - The name the caller sent; `undefined` means all targets.
 * @returns One target, or all of them in the registry's order.
 * @throws UnknownTargetError or TargetListingError, as {@link resolveTarget}.
 */
export async function resolveTargets(
  registry: TargetRegistry,
  name: string | undefined,
): Promise<readonly Target[]> {
  if (name === undefined) {
    return listVisibleTargets(registry);
  }
  return [await resolveTarget(registry, name)];
}

/** Keeps a backend error's code and client-safe message; anything else is `internal`. */
function toListingError(error: unknown): TargetListingError {
  if (isOrcaBackendError(error)) {
    return new TargetListingError(error.code, error.message);
  }
  return new TargetListingError("internal", DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal);
}

/** The unknown-target message: the names the caller may use, never the name it sent. */
function describeAvailableTargets(names: readonly TargetName[]): string {
  if (names.length === 0) {
    return "Unknown target. No targets are available to this client.";
  }
  const listed = names.slice(0, MAX_NAMED_TARGETS).join(", ");
  const more =
    names.length > MAX_NAMED_TARGETS ? `, and ${names.length - MAX_NAMED_TARGETS} more` : "";
  return `Unknown target. Targets available to this client: ${listed}${more}.`;
}
