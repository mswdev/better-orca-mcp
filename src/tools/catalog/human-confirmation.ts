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
/** The most arguments a prompt lists; it says how many more there are. */
export const MAX_PROMPT_ARGUMENTS = 12;
/** The longest argument value a prompt shows; a longer one is cut and marked. */
export const MAX_PROMPT_VALUE_LENGTH = 160;
/** What follows a value that was cut. */
const CUT_MARKER = "…(cut)";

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
  const confirm: ConfirmFn = async (prompt) => {
    const subject = confirmationSubject(call, prompt);
    const answer = await readAnswer(clientInput, subject, tickets);
    if (answer !== undefined) {
      return answer;
    }
    if (!clientInput.canElicit) {
      return "unavailable";
    }
    const request = inputRequired.elicit({
      message: promptMessage(call, prompt),
      requestedSchema: ConfirmationFormSchema,
    });
    const requestState = await tickets.issue(subject);
    pending = new ClientInputRequest(
      inputRequired({ inputRequests: { [CONFIRMATION_INPUT_KEY]: request }, requestState }),
    );
    return "pending";
  };
  return { confirm, pendingRequest: () => pending };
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
 * The text the person reads: what runs, where, its class, and its arguments. Each value is
 * JSON-quoted, so no value can add a line or pass for another argument, and long values and long
 * lists are cut with a note saying so. Secrets are removed at the strict level.
 *
 * @param call - The call as it will run.
 * @param prompt - What the gate asks to confirm.
 * @returns The prompt's message.
 */
export function promptMessage(call: ConfirmationCall, prompt: ConfirmationPrompt): string {
  const lines = [
    `An MCP client asks to run a ${prompt.operationClass} Orca command. Allow it?`,
    `Command: ${formatOperationAddress(prompt.operation)}`,
    `Target: ${prompt.target}`,
    `Class: ${prompt.operationClass}`,
    ...argumentLines(call),
  ];
  return redactText(lines.join("\n"));
}

/** The argument lines: none, or each argument up to the limit and a count of the rest. */
function argumentLines(call: ConfirmationCall): string[] {
  const rendered = [
    ...call.positionals.map(quoted),
    ...Object.entries(call.flags).flatMap(([name, value]) => flagWords(name, value)),
  ];
  if (rendered.length === 0) {
    return ["Arguments: none"];
  }
  const shown = rendered.slice(0, MAX_PROMPT_ARGUMENTS).map((argument) => `  ${argument}`);
  const hidden = rendered.length - shown.length;
  const more = hidden > 0 ? [`  (${hidden} more arguments not shown)`] : [];
  return ["Arguments:", ...shown, ...more];
}

/** One flag as the CLI receives it: a bare switch, or one `--name=value` per value. */
function flagWords(name: string, value: CliFlagValue): string[] {
  if (value === true) {
    return [`--${name}`];
  }
  const values = typeof value === "string" ? [value] : value;
  return values.map((each) => `--${name}=${quoted(each)}`);
}

/** A value, cut at the prompt's limit, as a JSON string. */
function quoted(value: string): string {
  if (value.length <= MAX_PROMPT_VALUE_LENGTH) {
    return JSON.stringify(value);
  }
  return `${JSON.stringify(value.slice(0, MAX_PROMPT_VALUE_LENGTH))}${CUT_MARKER}`;
}
