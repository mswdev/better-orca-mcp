/**
 * The words a script, and the tool's list of calls, get when a host call gives no value. Every
 * sentence here is fixed. An error's own text can carry a path, a host name or Orca's words, so
 * it never passes through: not a backend message, not Orca's error text, not a listing's detail.
 * The gate's denial messages are fixed sentences too (`policy/engine/denial-messages.ts`), and
 * they are the only text taken from an outcome.
 */
import type { GatedFailureCode } from "../../policy/access/gated-call.js";
import type { HostAnswer, HostCallNote } from "../../sandbox/host.js";

/** One fixed sentence per code a call to Orca can fail with. */
export const FAILURE_WORDS: Readonly<Record<GatedFailureCode, string>> = {
  target_unreachable: "The target's Orca could not be reached.",
  target_unauthenticated: "The target's Orca refused this server's pairing.",
  timeout: "The call to Orca did not finish in time.",
  cancelled: "The call to Orca was cancelled.",
  not_supported: "The target's Orca does not support this operation.",
  incompatible_protocol: "The target's Orca speaks an incompatible protocol version.",
  invalid_arguments: "Orca did not accept the arguments for this operation.",
  target_selection_rejected: "The arguments tried to choose a target; only this server does that.",
  backend_unavailable: "This server cannot reach Orca right now.",
  orca_error: "Orca reported an error for this operation.",
  internal: "The call failed inside this server.",
  unexpected_answer:
    "Orca answered in a form this server does not read, or with more than it reads at once.",
};

/** A target the caller may not use: one sentence for a name no target has and one not allowed. */
export const UNKNOWN_TARGET_WORDS =
  "Unknown target. Call orca.targets() for the targets this script may use.";

/** An `rpc:` operation: only the CLI backend is connected. */
export const RPC_NOT_CONNECTED_WORDS =
  "This server runs only cli: operations; rpc: operations are not connected.";

/** An operation address that does not parse. */
export const INVALID_OPERATION_WORDS =
  'The operation is not a valid address. Pass one as orca.search names it, such as "cli:worktree list".';

/** An operation the catalog does not have. */
export const UNKNOWN_OPERATION_WORDS =
  "The catalog has no such operation. Call orca.search to find one.";

/** `orca.run`'s third argument does not have the expected shape. */
export const INVALID_RUN_ARGUMENTS_WORDS =
  'orca.run takes { positionals: [strings], flags: { name: true | string | [strings] } } as its third argument; flag names are lowercase with no dashes in front, and no positional starts with "--".';

/** `orca.search`'s options do not have the expected shape. */
export const INVALID_SEARCH_OPTIONS_WORDS =
  "orca.search takes { limit: 1 to 50, includeHidden: boolean, includeRefused: boolean } as its options.";

/**
 * Orca's own error code, when it is a plain lower-case word joined by underscores (such as
 * `worktree_not_found`): such a word cannot hold a path or a host name. Anything else is dropped.
 */
const ORCA_CODE_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

/**
 * Orca's error code, when it is safe to repeat.
 *
 * @param orcaCode - The code Orca answered with, if any.
 * @returns The code, or `undefined` when there is none or it is not a plain code.
 */
export function safeOrcaCode(orcaCode: string | undefined): string | undefined {
  return orcaCode !== undefined && ORCA_CODE_PATTERN.test(orcaCode) ? orcaCode : undefined;
}

/**
 * A refusal: nothing ran, and no Orca was asked.
 *
 * @param code - A short lower-case code.
 * @param message - One of the fixed sentences.
 * @param note - Facts for the call record, if any.
 * @returns The answer.
 */
export function refusal(code: string, message: string, note?: HostCallNote): HostAnswer {
  return { status: "refused", code, message, ...(note === undefined ? {} : { note }) };
}

/**
 * A failure of a call to Orca, in fixed words, with Orca's code when it is safe to repeat.
 *
 * @param code - The failure's code.
 * @param orcaCode - Orca's own error code, if any.
 * @param note - Facts for the call record.
 * @returns The answer.
 */
export function failed(
  code: GatedFailureCode,
  orcaCode: string | undefined,
  note: HostCallNote,
): HostAnswer {
  const safeCode = safeOrcaCode(orcaCode);
  const words = FAILURE_WORDS[code];
  if (safeCode === undefined) {
    return { status: "failed", code, message: words, note };
  }
  const message = `${words} Orca's code: ${safeCode}.`;
  return { status: "failed", code, message, note: { ...note, orcaCode: safeCode } };
}
