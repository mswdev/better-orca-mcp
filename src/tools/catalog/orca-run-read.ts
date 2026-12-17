import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { type RunInput, RunInputSchema, runCommand, runRefusalError } from "./run-command.js";
import { type RunOutput, RunOutputSchema } from "./run-output.js";

/** The tool's name. */
export const ORCA_RUN_READ_TOOL_NAME = "orca_run_read";

/** What a class-limit refusal tells the client to do instead. */
export const RUN_READ_CLASS_HINT =
  "orca_run_read runs only calls the gate classes as read; call orca_run_write for this one.";

const DESCRIPTION = [
  "Run one Orca CLI command, or runtime method (rpc:, with params), that only reads, on one target, and get Orca's JSON answer.",
  "Orca is a desktop app that runs coding agents in git worktrees; a target is one machine running Orca (see orca_targets).",
  "Find the command with orca_search and its arguments with orca_describe first.",
  "The server's policy gate classes every call by the command and the arguments given: this tool runs a call only when that class is read, and refuses any other call without running it (use orca_run_write for those).",
  "The answer is under `untrusted`, with secrets removed.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * `orca_run_read`: any catalogued CLI command whose call the gate classes `read`.
 *
 * "Read" is the class the gate applied to this very call, with its arguments, never the
 * command's name: the gate refuses the call for its class limit before the tier matrix, so a
 * call that would write never runs here, even in a tier that allows writes.
 */
export const ORCA_RUN_READ_TOOL = defineTool<RunInput, RunOutput>({
  name: ORCA_RUN_READ_TOOL_NAME,
  title: "Run a read-only Orca command",
  description: DESCRIPTION,
  input: RunInputSchema,
  output: RunOutputSchema,
  // Reads only, but from any command on any target the operator allows: an open world.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  handle: runRead,
});

/** Runs one call the gate classes `read`, or refuses it. */
async function runRead(call: ToolCall<RunInput>): Promise<RunOutput> {
  const result = await runCommand(call, { classLimit: "read" });
  if (result.status === "refused") {
    throw runRefusalError(result.outcome, { classLimit: RUN_READ_CLASS_HINT });
  }
  return result.output;
}
