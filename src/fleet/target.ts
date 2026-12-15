/**
 * A target is one Orca runtime this server can act on: the Orca on the machine the server runs on
 * (`local`, stdio mode only) or a machine reached through a saved Orca pairing (`paired`).
 * Only the backend turns a target into a connection; callers name targets, never routes.
 */

/** The reserved name of the machine the server runs on. Orca reserves the same word. */
export const LOCAL_TARGET_NAME = "local";

/** Longest accepted target name. */
export const MAX_TARGET_NAME_LENGTH = 63;
/** Longest accepted Orca environment name. */
export const MAX_ENVIRONMENT_NAME_LENGTH = 128;

/** Lowercase letters, digits, `.`, `_` and `-`, starting with a letter or digit. */
const TARGET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
/** Highest C0 control character code. */
const LAST_C0_CONTROL = 0x1f;
/** DEL, the first code of the DEL and C1 control range. */
const FIRST_DEL_OR_C1_CONTROL = 0x7f;
/** Highest C1 control character code. */
const LAST_C1_CONTROL = 0x9f;
/** U+2028 LINE SEPARATOR and U+2029 PARAGRAPH SEPARATOR: line breaks a name may not hold. */
const UNICODE_LINE_BREAK_CODES: ReadonlySet<number> = new Set([0x2028, 0x2029]);

/** A validated target name. Build one with {@link parseTargetName}. */
export type TargetName = string & { readonly __brand: "TargetName" };

/** Where a target's Orca runs. */
export type TargetKind = "local" | "paired";

/** The Orca on the machine this server runs on (stdio mode). */
export interface LocalTarget {
  readonly kind: "local";
  readonly name: TargetName;
}

/** A machine reached through a pairing saved in Orca's environment store. */
export interface PairedTarget {
  readonly kind: "paired";
  readonly name: TargetName;
  /** Name of the saved Orca environment (`orca environment list`) used to reach this machine. */
  readonly environmentName: string;
}

/** One Orca runtime. */
export type Target = LocalTarget | PairedTarget;

/**
 * Pairs an identifier a tool returns (terminal handle, session id, worktree id) with the
 * target that issued it. Identifiers belong to the runtime that issued them, so every tool that
 * takes an identifier also takes its target.
 */
export interface TargetScoped<T> {
  /** The target that issued the identifier. */
  readonly target: TargetName;
  /** The identifier, as that target's Orca reported it. */
  readonly id: T;
}

/**
 * Checks a candidate target name.
 *
 * @param value - Any string.
 * @returns True when `value` is 1 to {@link MAX_TARGET_NAME_LENGTH} characters of lowercase
 *   letters, digits, `.`, `_` and `-`, starting with a letter or digit.
 */
export function isValidTargetName(value: string): boolean {
  return value.length <= MAX_TARGET_NAME_LENGTH && TARGET_NAME_PATTERN.test(value);
}

/**
 * Validates a target name.
 *
 * @param value - Candidate name, for example from configuration or a tool argument.
 * @returns The name as a {@link TargetName}.
 * @throws Error when the name is invalid. The message quotes the rule, not the value.
 * @example parseTargetName("build-server") // "build-server"
 */
export function parseTargetName(value: string): TargetName {
  if (!isValidTargetName(value)) {
    throw new Error(
      `Invalid target name: use 1-${MAX_TARGET_NAME_LENGTH} lowercase letters, digits, ".", "_" or "-", starting with a letter or digit`,
    );
  }
  return value as TargetName;
}

/**
 * Builds the target for the machine the server runs on.
 *
 * @returns The `local` target.
 */
export function createLocalTarget(): LocalTarget {
  return { kind: "local", name: LOCAL_TARGET_NAME as TargetName };
}

/**
 * Builds a paired target.
 *
 * @param spec - The target name and the saved Orca environment name that reaches it.
 * @returns The paired target.
 * @throws Error when the name is invalid or reserved, or the environment name is unusable.
 */
export function createPairedTarget(spec: { name: string; environmentName: string }): PairedTarget {
  const name = parseTargetName(spec.name);
  if (name === LOCAL_TARGET_NAME) {
    throw new Error(`"${LOCAL_TARGET_NAME}" is reserved for the machine this server runs on`);
  }
  assertUsableEnvironmentName(spec.environmentName);
  return { kind: "paired", name, environmentName: spec.environmentName };
}

/**
 * Pairs an identifier with the target that issued it.
 *
 * @param target - The issuing target, or its name.
 * @param id - The identifier.
 * @returns The scoped identifier.
 */
export function scopeToTarget<T>(target: Target | TargetName, id: T): TargetScoped<T> {
  return { target: typeof target === "string" ? target : target.name, id };
}

/** Orca environment names are free text; refuse the ones the CLI cannot take safely. */
function assertUsableEnvironmentName(environmentName: string): void {
  const length = environmentName.length;
  if (length === 0 || length > MAX_ENVIRONMENT_NAME_LENGTH) {
    throw new Error(`Environment name must be 1-${MAX_ENVIRONMENT_NAME_LENGTH} characters`);
  }
  if (hasControlCharacter(environmentName) || environmentName.startsWith("-")) {
    throw new Error(
      "Environment name must not contain control characters or line separators, or start with '-'",
    );
  }
  if (normalizeLikeOrca(environmentName) === LOCAL_TARGET_NAME) {
    throw new Error(`"${LOCAL_TARGET_NAME}" always means Orca's own machine, never a pairing`);
  }
}

/**
 * C0 controls, DEL, C1 controls and the Unicode line and paragraph separators are never valid in
 * a name passed to the Orca CLI: a name is one line, as this server shows it (`untrusted-text.ts`
 * in `policy/`, which this layer may not import, replaces the same characters).
 */
function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    // Every one of them is in the Basic Multilingual Plane, so one UTF-16 unit is enough.
    const code = character.charCodeAt(0);
    if (UNICODE_LINE_BREAK_CODES.has(code)) {
      return true;
    }
    return code <= LAST_C0_CONTROL || (code >= FIRST_DEL_OR_C1_CONTROL && code <= LAST_C1_CONTROL);
  });
}

/** Compares a typed name the way Orca does: trimmed, unquoted, case-insensitive, composed. */
function normalizeLikeOrca(value: string): string {
  const trimmed = value.trim();
  const quote = trimmed[0];
  const isQuoted =
    trimmed.length >= 2 && (quote === "'" || quote === '"') && trimmed.at(-1) === quote;
  const unquoted = isQuoted ? trimmed.slice(1, -1) : trimmed;
  return unquoted.trim().toLowerCase().normalize("NFC");
}
