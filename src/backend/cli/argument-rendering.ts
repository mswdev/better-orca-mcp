import { type CallContext, callError } from "../_shared/error-shaping.js";
import { TARGET_SELECTION_FLAGS } from "../request.js";

/**
 * Renders caller arguments as CLI tokens that Orca's parser reads back exactly.
 *
 * Orca's parser (`parseArgs` in `src/cli/arguments/args.ts`, pinned commit) treats every token
 * starting `--` as a flag, reads `--name=value` as one flag whatever the value holds, and lets a
 * bare `--name` take the next token as its value unless that token starts with `--`. It has no
 * `--` terminator, and the last occurrence of a flag wins. So:
 *
 * - valued flags are always one `--name=value` token, so a value can never become a flag;
 * - positionals may not start with `--`, so none can become a flag;
 * - positionals are placed before every flag, so a bare flag can never take one as its value;
 * - flag names are checked before anything else, so `environment=x` cannot pass as a name and
 *   render as `--environment=x=…`.
 */

/** The flag prefix Orca's parser recognises. */
export const FLAG_PREFIX = "--";

/**
 * Flags only the backend sets. `json` and `help` are Orca's global switches (`CLI_GLOBAL_FLAGS` in
 * `src/shared/cli/cli-argument-boundary.ts`): `--json=false` or `--help` would print something
 * other than the envelope. `full` is added to every `orchestration` command.
 */
export const BACKEND_OWNED_FLAGS = ["json", "help", "full"] as const;

/** Lowercase letters, digits and `-`, starting with a letter or digit: every Orca flag name. */
const FLAG_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
/** The NUL character; Node refuses it in arguments, with an error that echoes them. */
const NUL = "\u0000";
/** A lone argument Orca turns into `open-url` (`src/cli/cli-main.ts:81`), or a pairing link. */
const BARE_LINK_PATTERN = /^(orca|https?):\/\//i;

const RESERVED_FLAGS: ReadonlySet<string> = new Set<string>(BACKEND_OWNED_FLAGS);
const SELECTION_FLAGS: ReadonlySet<string> = new Set<string>(TARGET_SELECTION_FLAGS);

/**
 * Renders one flag token.
 *
 * @param name - Flag name without `--`.
 * @param value - `true` for a bare flag, or its value.
 * @returns `--name` or `--name=value`.
 */
export function renderFlag(name: string, value: string | true): string {
  return value === true ? `${FLAG_PREFIX}${name}` : `${FLAG_PREFIX}${name}=${value}`;
}

/**
 * Validates and renders caller flags.
 *
 * @param flags - Flags by name; a list renders one token per item.
 * @param context - The call, for errors.
 * @returns The flag tokens, in the order given.
 * @throws OrcaBackendError `invalid_arguments` for a malformed name, a backend-owned flag or a NUL
 *   byte; `target_selection_rejected` for a target-selection flag. Messages never quote values.
 */
export function renderFlagTokens(
  flags: Readonly<Record<string, true | string | readonly string[]>>,
  context: CallContext,
): string[] {
  const tokens: string[] = [];
  for (const [name, value] of Object.entries(flags)) {
    assertCallerFlagName(name, context);
    const values = typeof value === "object" ? value : [value];
    for (const item of values) {
      assertNoNul(item === true ? "" : item, context);
      tokens.push(renderFlag(name, item));
    }
  }
  return tokens;
}

/**
 * Validates positionals.
 *
 * @param positionals - Positional arguments.
 * @param context - The call, for errors.
 * @returns The positionals, unchanged.
 * @throws OrcaBackendError `invalid_arguments` for a positional starting `--` or holding NUL.
 */
export function renderPositionals(
  positionals: readonly string[],
  context: CallContext,
): readonly string[] {
  for (const positional of positionals) {
    assertNoNul(positional, context);
    if (positional.startsWith(FLAG_PREFIX)) {
      throw callError(context, "invalid_arguments", "Positional arguments may not start with --.");
    }
  }
  return positionals;
}

/**
 * Refuses a call whose whole command is a single bare link, which Orca would open as a URL
 * instead of parsing (`src/cli/cli-main.ts:80-81`). Orca does that only for a one-token argument
 * list, which the backend's own `--json` already rules out; this refuses the caller's intent too.
 *
 * @param argv - The caller's tokens: command words, positionals and flags, before the backend
 *   appends any.
 * @param context - The call, for errors.
 * @throws OrcaBackendError `invalid_arguments` for a lone `orca://`, `http://` or `https://`.
 */
export function assertNotBareLink(argv: readonly string[], context: CallContext): void {
  if (argv.length === 1 && argv.some((token) => BARE_LINK_PATTERN.test(token))) {
    throw callError(context, "invalid_arguments", "A lone link is not a command.");
  }
}

/**
 * Refuses a NUL byte.
 *
 * @param value - Any argument text.
 * @param context - The call, for errors.
 * @throws OrcaBackendError `invalid_arguments` when `value` holds NUL.
 */
export function assertNoNul(value: string, context: CallContext): void {
  if (value.includes(NUL)) {
    throw callError(context, "invalid_arguments", "Arguments may not contain NUL characters.");
  }
}

/** Checks a caller's flag name: well formed, not backend-owned, not a selection flag. */
function assertCallerFlagName(name: string, context: CallContext): void {
  if (!FLAG_NAME_PATTERN.test(name)) {
    throw callError(
      context,
      "invalid_arguments",
      "Flag names must be lowercase letters, digits and '-'.",
    );
  }
  if (SELECTION_FLAGS.has(name)) {
    throw callError(context, "target_selection_rejected");
  }
  if (RESERVED_FLAGS.has(name)) {
    throw callError(context, "invalid_arguments", "This flag is set by the server itself.");
  }
}
