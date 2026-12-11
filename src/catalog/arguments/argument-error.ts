/** Why the catalog refuses a call's arguments. */
export const ARGUMENT_ERROR_CODES = [
  "unknown_command",
  "always_refused",
  "not_validatable",
  "target_selection_flag",
  "backend_owned_flag",
  "unknown_flag",
  "switch_given_value",
  "missing_value",
  "repeated_flag",
  "local_path_flag",
  "empty_positional",
  "positional_looks_like_flag",
  "too_many_positionals",
  "positional_flag_conflict",
  "dispatches_elsewhere",
] as const;

/** One of {@link ARGUMENT_ERROR_CODES}. */
export type ArgumentErrorCode = (typeof ARGUMENT_ERROR_CODES)[number];

/**
 * One refusal, safe to return to an MCP client: it names the flag or the positional's index and
 * never repeats a value the client sent.
 */
export interface ArgumentError {
  /** What is wrong. */
  readonly code: ArgumentErrorCode;
  /** One sentence for the client. */
  readonly message: string;
  /** The flag, without `--`, when the error is about one and its name is well-formed. */
  readonly flag?: string;
  /** The zero-based index of the positional, when the error is about one. */
  readonly position?: number;
}

/** A flag name as Orca spells them; any other name is never echoed. */
const FLAG_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** Longest flag name echoed back. */
const MAX_ECHOED_FLAG_LENGTH = 64;

/**
 * True when a flag name is safe to put in an error: Orca's spelling and short.
 *
 * @param name - A flag name a client sent.
 * @returns Whether it may be echoed.
 */
export function isEchoableFlagName(name: string): boolean {
  return name.length <= MAX_ECHOED_FLAG_LENGTH && FLAG_NAME.test(name);
}

/**
 * Builds an error about a flag. A malformed name is replaced by "a flag", so a value smuggled into
 * a name is never repeated.
 *
 * @param code - What is wrong.
 * @param name - The flag name the client sent.
 * @param problem - The rest of the sentence, after the flag.
 * @returns The error.
 */
export function flagError(code: ArgumentErrorCode, name: string, problem: string): ArgumentError {
  if (!isEchoableFlagName(name)) {
    return { code, message: `A flag with a malformed name ${problem}.` };
  }
  return { code, message: `--${name} ${problem}.`, flag: name };
}

/**
 * Builds an error about a positional.
 *
 * @param code - What is wrong.
 * @param position - Its zero-based index.
 * @param problem - The rest of the sentence.
 * @returns The error.
 */
export function positionalError(
  code: ArgumentErrorCode,
  position: number,
  problem: string,
): ArgumentError {
  return { code, message: `Positional ${position + 1} ${problem}.`, position };
}
