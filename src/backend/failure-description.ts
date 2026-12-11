import type { TargetHealthError } from "../fleet/target-health.js";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES, isOrcaBackendError } from "./errors.js";

/**
 * Describes a failed backend call for a client: an `OrcaBackendError` keeps its code and its
 * client-safe message; anything else becomes `internal` with the standard sentence, because its
 * message may hold anything. Pass it to `fanOut` as `describeError`.
 *
 * @param error - Anything a backend call threw.
 * @returns A code and a client-safe message.
 */
export function describeBackendFailure(error: unknown): TargetHealthError {
  if (isOrcaBackendError(error)) {
    return { code: error.code, message: error.message };
  }
  return { code: "internal", message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal };
}
