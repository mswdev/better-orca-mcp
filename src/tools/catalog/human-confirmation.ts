/**
 * The confirm function `orca_run_write` hands to the policy gate: it asks the person in the client
 * through MCP elicitation, and counts only their answer.
 *
 * The gate calls it only where the caller's tier needs a confirmation (a `destructive` call in the
 * `full-confirm` tier). On the first call it returns `pending` and keeps an `input_required`
 * result for the tool to return; the client asks the person and calls the tool again with the
 * answer and the ticket. On that call the gate runs every check again and asks again, and this
 * function then reads the answer. A `confirm: true` tool argument is never an answer: the tool has
 * no such argument, and only an accepted form whose ticket names this very call counts.
 */
import { createHash } from "node:crypto";
import { inputRequired, inputResponse } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CliFlags, CliFlagValue } from "../../backend/request.js";
import { formatOperationAddress } from "../../catalog/operation.js";
import type { AuthContext } from "../../policy/auth-context.js";
import type {
  ConfirmationOutcome,
  ConfirmationPrompt,
  ConfirmFn,
} from "../../policy/confirmation.js";
import { redactText } from "../../redaction.js";
import { type ClientInput, ClientInputRequest } from "../_shared/client-input.js";
import { ConfirmationTickets } from "./confirmation-tickets.js";

/** The key of the one input request a confirmation prompt sends. */
export const CONFIRMATION_INPUT_KEY = "confirm";
/** The most arguments a prompt shows; a call with more is never put to the person. */
export const MAX_PROMPT_ARGUMENTS = 24;
/** The longest argument value a prompt shows; a call with a longer one is never put to the person. */
export const MAX_PROMPT_VALUE_LENGTH = 512;
/**
 * Characters a person cannot see, or that change how what they see reads: controls, format
 * characters (bidirectional marks, embeddings, overrides and isolates, zero-width characters, the
 * byte order mark, tags), private-use and unassigned code points, every separator except the
 * plain space, and every default-ignorable code point (such as variation selectors and fillers).
 * A prompt shows each as an escape. (`JSON.stringify` already escapes C0 controls and lone
 * surrogates.)
 */
const INVISIBLE_CHARACTERS =
  /(?! )[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Z}\p{Default_Ignorable_Code_Point}]/gu;
/** Hex digits in a `\uXXXX` escape; a code point past them is shown as `\u{XXXXX}`. */
const ESCAPE_DIGITS = 4;
/** The radix of a `\uXXXX` escape. */
const HEX_RADIX = 16;
/** Said under the arguments when the redactor hid a value. */
const HIDDEN_VALUES_LINE = "Some values that look like secrets are hidden above.";

/** The form the person fills in: one yes-or-no box. */
const ConfirmationFormSchema = z.object({
  confirm: z.boolean().describe("Run this command"),
});

/** The one ledger of the process: the retry that answers may reach another server instance. */
const PROCESS_TICKETS = new ConfirmationTickets();

/** The call a person is asked to confirm, exactly as it will run. */
export interface ConfirmationCall {
  /** The tool asking. */
  readonly tool: string;
  /** Who is calling. */
  readonly caller: AuthContext;
  /** Positional arguments, in order. */
  readonly positionals: readonly string[];
  /** Flags by name. */
  readonly flags: CliFlags;
}

/** A confirm function for the gate, and the prompt it left for the tool to return. */
export interface ClientConfirmation {
  /** Hand this to the gate as `confirm`. */
  readonly confirm: ConfirmFn;
  /** The prompt to return when the gate answered `confirmation_pending`; undefined before. */
  pendingRequest(): ClientInputRequest | undefined;
  /** True when the call was not put to the person because a prompt could not show all of it. */
  wasTooLongToShow(): boolean;
}

/**
 * Builds the confirm function for one call.
 *
 * @param call - The call as it will run: tool, caller and arguments.
 * @param clientInput - What the client can show and what it answered on this call.
 * @param tickets - The ticket ledger; the process's own by default.
 * @returns The confirm function and the prompt it may leave behind.
 */
export function confirmThroughClient(
  call: ConfirmationCall,
  clientInput: ClientInput,
  tickets: ConfirmationTickets = PROCESS_TICKETS,
): ClientConfirmation {
  let pending: ClientInputRequest | undefined;
  let isTooLong = false;
  const confirm: ConfirmFn = async (prompt) => {
    const subject = confirmationSubject(call, prompt);
    const answer = await readAnswer(clientInput, subject, tickets);
    if (answer !== undefined) {
      return answer;
    }
    const message = promptMessage(call, prompt);
    isTooLong = message === undefined;
    if (!clientInput.canElicit || message === undefined) {
      return "unavailable";
    }
    const request = inputRequired.elicit({ message, requestedSchema: ConfirmationFormSchema });
    const requestState = await tickets.issue(subject);
    pending = new ClientInputRequest(
      inputRequired({ inputRequests: { [CONFIRMATION_INPUT_KEY]: request }, requestState }),
    );
    return "pending";
  };
  return { confirm, pendingRequest: () => pending, wasTooLongToShow: () => isTooLong };
}

/**
 * The person's answer on this call, when it carries one for this very call: `confirmed` only for
 * an accepted form with the box ticked. Undefined when there is no answer, or its ticket is
 * forged, expired, already used or for another call; the person is then asked afresh.
 */
async function readAnswer(
  clientInput: ClientInput,
  subject: string,
  tickets: ConfirmationTickets,
): Promise<Exclude<ConfirmationOutcome, "pending" | "unavailable"> | undefined> {
  const response = inputResponse(clientInput.responses, CONFIRMATION_INPUT_KEY);
  if (clientInput.requestState === undefined || response.kind !== "elicit") {
    return undefined;
  }
  if (!(await tickets.redeem(clientInput.requestState, subject, clientInput.context))) {
    return undefined;
  }
  const isAccepted = response.action === "accept" && response.content?.confirm === true;
  return isAccepted ? "confirmed" : "declined";
}

/**
 * The digest a ticket names: tool, caller, target, operation, class and every argument. A ticket
 * for one call answers no other, and the ticket holds the digest, never the arguments.
 *
 * @param call - The call as it will run.
 * @param prompt - What the gate asks to confirm.
 * @returns A SHA-256 hex digest.
 */
export function confirmationSubject(call: ConfirmationCall, prompt: ConfirmationPrompt): string {
  const canonical = JSON.stringify({
    tool: call.tool,
    caller: [call.caller.scheme, call.caller.clientId, call.caller.tier],
    target: prompt.target,
    operation: formatOperationAddress(prompt.operation),
    operationClass: prompt.operationClass,
    positionals: call.positionals,
    flags: Object.entries(call.flags).sort(([left], [right]) => left.localeCompare(right)),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * The text the person reads: what runs, where, its class, and every argument, in full. Each value
 * is JSON-quoted with invisible and reordering characters escaped, so no value can add a line,
 * hide text or pass for another argument; flags come in name order, switches first. Secrets are
 * removed at the strict level, which replaces whatever looks like one (a caller can shape a value
 * so that it does), and then the prompt says that values are hidden, so the person can decline a
 * call they cannot fully see.
 *
 * @param call - The call as it will run.
 * @param prompt - What the gate asks to confirm.
 * @returns The prompt's message, or undefined when the call has more arguments, or a longer value,
 *   than a prompt shows: such a call is never put to the person, so no argument is left out.
 */
export function promptMessage(
  call: ConfirmationCall,
  prompt: ConfirmationPrompt,
): string | undefined {
  const argumentLines = argumentLinesOf(call);
  if (argumentLines === undefined) {
    return undefined;
  }
  const text = [
    `An MCP client asks to run a ${prompt.operationClass} Orca command. Allow it?`,
    `Command: ${formatOperationAddress(prompt.operation)}`,
    `Target: ${prompt.target}`,
    `Class: ${prompt.operationClass}`,
    ...argumentLines,
  ].join("\n");
  const redacted = redactText(text);
  return redacted === text ? text : `${redacted}\n${HIDDEN_VALUES_LINE}`;
}

/** The argument lines, or undefined when a prompt cannot show every argument in full. */
function argumentLinesOf(call: ConfirmationCall): string[] | undefined {
  const values = [...call.positionals, ...Object.values(call.flags).flat()];
  if (values.some((value) => typeof value === "string" && value.length > MAX_PROMPT_VALUE_LENGTH)) {
    return undefined;
  }
  const words = [...call.positionals.map(quoted), ...flagWordsInOrder(call.flags)];
  if (words.length > MAX_PROMPT_ARGUMENTS) {
    return undefined;
  }
  return words.length === 0
    ? ["Arguments: none"]
    : ["Arguments:", ...words.map((word) => `  ${word}`)];
}

/** Every flag as the CLI receives it, switches first, each group in name order. */
function flagWordsInOrder(flags: CliFlags): string[] {
  const byName = Object.entries(flags).sort(([left], [right]) => left.localeCompare(right));
  const switches = byName.filter(([, value]) => value === true);
  const valued = byName.filter(([, value]) => value !== true);
  return [...switches, ...valued].flatMap(([name, value]) => flagWords(name, value));
}

/** One flag: a bare switch, or one `--name=value` per value. */
function flagWords(name: string, value: CliFlagValue): string[] {
  if (value === true) {
    return [`--${name}`];
  }
  const values = typeof value === "string" ? [value] : value;
  return values.map((each) => `--${name}=${quoted(each)}`);
}

/** A value as a JSON string, with every invisible or reordering character escaped. */
function quoted(value: string): string {
  return JSON.stringify(value).replace(INVISIBLE_CHARACTERS, escapedCodePoint);
}

/** One character as `\uXXXX`, or as `\u{XXXXX}` past the Basic Multilingual Plane. */
function escapedCodePoint(character: string): string {
  const code = Number(character.codePointAt(0)).toString(HEX_RADIX);
  return code.length > ESCAPE_DIGITS ? `\\u{${code}}` : `\\u${code.padStart(ESCAPE_DIGITS, "0")}`;
}
