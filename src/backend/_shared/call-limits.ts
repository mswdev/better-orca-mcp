import type { BackendCallOptions } from "../request.js";
import { type CallContext, callError } from "./error-shaping.js";

/** The smallest page: the longest UTF-8 character, so every page holds at least one. */
export const MIN_PAGE_BYTES = 4;
/** The longest delay Node's timers honour; a longer one fires at once. */
export const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Refuses limits the backend cannot honour: a page smaller than one character, or a timeout that
 * is not a whole number of milliseconds a timer can wait.
 *
 * @param options - The request's options, if any.
 * @param context - The call, for the error.
 * @throws OrcaBackendError `invalid_arguments` naming the unusable limit.
 */
export function assertUsableLimits(
  options: BackendCallOptions | undefined,
  context: CallContext,
): void {
  const { outputLimitBytes, timeoutMs } = options ?? {};
  if (outputLimitBytes !== undefined && !isWholeNumberBetween(outputLimitBytes, MIN_PAGE_BYTES)) {
    throw callError(
      context,
      "invalid_arguments",
      `outputLimitBytes must be at least ${MIN_PAGE_BYTES}.`,
    );
  }
  if (timeoutMs !== undefined && !isWholeNumberBetween(timeoutMs, 1, MAX_TIMEOUT_MS)) {
    throw callError(context, "invalid_arguments", "timeoutMs must be a positive whole number.");
  }
}

/** True for a whole number from `minimum` to `maximum`. */
function isWholeNumberBetween(
  value: number,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
