/**
 * The words a script, and the tool's list of calls, get when a host call gives no value. Orca's
 * own words never pass as this server's: a backend error's `message` is this server's sentence,
 * and Orca's explanation reaches the script only apart from it, as `error.untrusted.message`.
 *
 * - A failure the target's Orca gave, or one cut off or lost on the way, gets the same fixed
 *   sentence for its code as a tool reports (`GATED_FAILURE_WORDS`).
 * - A refusal this server made before the target's Orca was asked (`isRefusedByThisServer`) gets
 *   the sentence a tool shows for it, bounded and redacted as a tool's error is: it says what to
 *   change, and the fixed sentence for its code would name the target's Orca as the refuser.
 *   Every such sentence is fixed, or holds only a constant, a catalog address, the call's surface,
 *   or the method or parameter name the script itself sent; none holds a path, a host name or
 *   Orca's words.
 * - The gate's denial messages are taken as they are (`policy/engine/denial-messages.ts`): fixed
 *   sentences that likewise name only the script's own flags, parameters and method.
 */
import {
  GATED_FAILURE_WORDS,
  type GatedFailure,
  type GatedFailureCode,
} from "../../policy/access/gated-call.js";
import { toErrorMessage, toOrcaCode } from "../../policy/access/untrusted-text.js";
import type { HostAnswer, HostCallNote } from "../../sandbox/host.js";
import { isRefusedByThisServer } from "../_shared/action-errors.js";

/** One fixed sentence per code a call to Orca can fail with: the tools' words for the code. */
export const FAILURE_WORDS: Readonly<Record<GatedFailureCode, string>> = GATED_FAILURE_WORDS;

/** A target the caller may not use: one sentence for a name no target has and one not allowed. */
export const UNKNOWN_TARGET_WORDS =
  "Unknown target. Call orca.targets() for the targets this script may use.";

/** An operation address that does not parse. */
export const INVALID_OPERATION_WORDS =
  'The operation is not a valid address. Pass one as orca.search names it, such as "cli:worktree list".';

/** An operation the catalog does not have. */
export const UNKNOWN_OPERATION_WORDS =
  "The catalog has no such operation. Call orca.search to find one.";

/** `orca.run`'s third argument does not have the expected shape. */
export const INVALID_RUN_ARGUMENTS_WORDS =
  'orca.run takes { positionals: [strings], flags: { name: true | string | [strings] } } for a cli: command, or { params: { ... } } for an rpc: method, as its third argument; flag names are lowercase with no dashes in front, and no positional starts with "--".';

/** `orca.search`'s options do not have the expected shape. */
export const INVALID_SEARCH_OPTIONS_WORDS =
  "orca.search takes { limit: 1 to 50, includeHidden: boolean, includeRefused: boolean, includeMethods: boolean } as its options.";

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
 * A failure of a call to Orca, in this server's words, with Orca's code when it is a plain code,
 * and Orca's own explanation apart from the words, for the script to read as `untrusted.message`.
 *
 * @param failure - The failure: its code, this server's sentence, Orca's code and Orca's
 *   explanation, if any.
 * @param note - Facts for the call record.
 * @param addedSentence - A fixed sentence the caller adds last, such as what may have run.
 * @returns The answer: for a refusal this server made, or a call it never started, the sentence
 *   a tool shows for it; for any other failure, the fixed sentence for its code.
 */
export function failed(
  failure: Pick<
    GatedFailure,
    "code" | "message" | "orcaCode" | "untrustedMessage" | "serverNeverStarted"
  >,
  note: HostCallNote,
  addedSentence?: string,
): HostAnswer {
  const safeCode = toOrcaCode(failure.orcaCode);
  const codeSentence = safeCode === undefined ? undefined : `Orca's code: ${safeCode}.`;
  // This server's own words when it refused the call or never started it: they say what did not
  // happen, where the code's fixed words would say a timeout may have taken effect.
  const isOwnWords = isRefusedByThisServer(failure) || failure.serverNeverStarted === true;
  const words = isOwnWords ? toErrorMessage(failure.message) : FAILURE_WORDS[failure.code];
  const message = [words, codeSentence, addedSentence]
    .filter((sentence): sentence is string => sentence !== undefined)
    .join(" ");
  const untrusted =
    failure.untrustedMessage === undefined
      ? {}
      : { untrusted: { message: failure.untrustedMessage } };
  const codeNote = safeCode === undefined ? note : { ...note, orcaCode: safeCode };
  return { status: "failed", code: failure.code, message, ...untrusted, note: codeNote };
}
