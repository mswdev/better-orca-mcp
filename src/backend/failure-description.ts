import type { TargetHealthError } from "../fleet/target-health.js";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES, isOrcaBackendError } from "./errors.js";

/**
 * Describes a failed backend call: an `OrcaBackendError` keeps its code, this server's words,
 * apart from them Orca's own explanation, and Orca's code, which the health check reads to tell
 * whether the target answered; anything else becomes `internal` with the standard sentence,
 * because its message may hold anything. Pass it to `fanOut` as `describeError`.
 *
 * @param error - Anything a backend call threw.
 * @returns A code, this server's words and, when Orca gave them, its explanation and its code.
 */
export function describeBackendFailure(error: unknown): TargetHealthError {
  if (!isOrcaBackendError(error)) {
    return { code: "internal", message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal };
  }
  const { code, message, orcaMessage, orcaCode, serverNeverStarted } = error;
  return {
    code,
    message,
    ...(orcaMessage === undefined ? {} : { untrustedMessage: orcaMessage }),
    ...(orcaCode === undefined ? {} : { orcaCode }),
    ...(serverNeverStarted === true ? { serverNeverStarted } : {}),
  };
}
