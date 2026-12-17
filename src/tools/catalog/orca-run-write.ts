import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import type { ClientInputRequest } from "../_shared/client-input.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { ToolError } from "../_shared/tool-error.js";
import {
  confirmThroughClient,
  MAX_PROMPT_ARGUMENTS,
  MAX_PROMPT_PARAMETERS_DEPTH,
  MAX_PROMPT_PARAMETERS_LENGTH,
  MAX_PROMPT_VALUE_LENGTH,
} from "./human-confirmation.js";
import { type RunInput, RunInputSchema, runCommand, runRefusalError } from "./run-command.js";
import { type RunOutput, RunOutputSchema } from "./run-output.js";

/** The tool's name. */
export const ORCA_RUN_WRITE_TOOL_NAME = "orca_run_write";

/** Why a destructive call that needs a confirmation was not put to the person. */
export const TOO_LONG_TO_SHOW = `This call needs a person's confirmation, and a prompt shows every argument in full: at most ${MAX_PROMPT_ARGUMENTS} arguments, each at most ${MAX_PROMPT_VALUE_LENGTH} characters, or parameters of at most ${MAX_PROMPT_PARAMETERS_LENGTH} characters of JSON nested at most ${MAX_PROMPT_PARAMETERS_DEPTH} levels, hiding no value except a secret parameter's own. This call cannot be shown that way, so it was not asked and did not run.`;

const DESCRIPTION = [
  "Run one Orca CLI command, or runtime method (rpc:, with params), that may change something, on one target, and get Orca's JSON answer: send input to agents, create or remove worktrees, change settings, run commands.",
  "Orca is a desktop app that runs coding agents in git worktrees; a target is one machine running Orca (see orca_targets).",
  "Find the command with orca_search and its arguments with orca_describe first; use orca_run_read for a command that only reads.",
  "The server's policy gate classes every call by the command and the arguments given, and runs it only if this client's tier allows that class.",
  "In the full-confirm tier a destructive call runs only after a person approves it in the client; a client that cannot show a prompt gets confirmation_unavailable.",
  "The answer is under `untrusted`, with secrets removed.",
  "A call that may change something and failed after it started (it timed out, was cancelled or lost its connection) may have taken effect: its error says to check before you retry and is not retryable. A call this server never started, for want of a free slot in time, says it did not run and can be retried.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * `orca_run_write`: any catalogued CLI command, whatever its class, as the caller's tier allows.
 * A destructive call in the `full-confirm` tier asks the person through MCP elicitation.
 */
export const ORCA_RUN_WRITE_TOOL = defineTool<RunInput, RunOutput>({
  name: ORCA_RUN_WRITE_TOOL_NAME,
  title: "Run an Orca command",
  description: DESCRIPTION,
  input: RunInputSchema,
  output: RunOutputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: true,
  },
  handle: runWrite,
});

/**
 * Runs one call through the gate with a confirm function that asks the person. When the gate
 * holds the call for a confirmation, the prompt the confirm function left is returned instead.
 */
async function runWrite(call: ToolCall<RunInput>): Promise<RunOutput | ClientInputRequest> {
  const { input, dependencies, clientInput } = call;
  const confirmation = confirmThroughClient(
    {
      tool: ORCA_RUN_WRITE_TOOL_NAME,
      caller: dependencies.auth,
      positionals: input.positionals ?? [],
      flags: input.flags ?? {},
      ...(input.params === undefined
        ? {}
        : { params: input.params as Readonly<Record<string, unknown>> }),
    },
    clientInput,
  );
  const result = await runCommand(call, { confirm: confirmation.confirm });
  if (result.status === "succeeded") {
    return result.output;
  }
  const pending = confirmation.pendingRequest();
  const { outcome } = result;
  const isDenied = outcome.status === "denied";
  if (isDenied && outcome.reason === "confirmation_pending" && pending !== undefined) {
    return pending;
  }
  if (isDenied && confirmation.couldNotShowInFull()) {
    throw new ToolError({ ...runRefusalError(outcome).details, message: TOO_LONG_TO_SHOW });
  }
  throw runRefusalError(outcome);
}
