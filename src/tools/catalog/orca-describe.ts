import { z } from "zod";
import { describeOperation } from "../../catalog/describe/operation-description.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { ToolError } from "../_shared/tool-error.js";
import {
  type DescriptionOutput,
  DescriptionOutputSchema,
  toDescriptionOutput,
} from "./description-output.js";
import { parseOperationInput, RunInputSchema } from "./run-command.js";

/** The tool's name. */
export const ORCA_DESCRIBE_TOOL_NAME = "orca_describe";

const InputSchema = z.strictObject({
  operation: RunInputSchema.shape.operation.describe(
    'The command, as orca_search names it, for example "cli:worktree rm". An alias resolves to its command.',
  ),
});

type Input = z.infer<typeof InputSchema>;

const DESCRIPTION = [
  "Describe one Orca CLI command before running it: its usage, positional arguments, flags and how each is written, Orca's notes and examples,",
  "its class and why, which flags keep that class and which raise it, the flags this server sets or refuses, the flags that open a path on this server's machine,",
  "and facts the class does not show.",
  "Orca is a desktop app that runs coding agents in git worktrees. Find commands with orca_search; run them with orca_run_read or orca_run_write.",
].join(" ");

/** `orca_describe`: one command as the catalog and the policy see it. Reaches no Orca. */
export const ORCA_DESCRIBE_TOOL = defineTool<Input, DescriptionOutput>({
  name: ORCA_DESCRIBE_TOOL_NAME,
  title: "Describe an Orca command",
  description: DESCRIPTION,
  input: InputSchema,
  output: DescriptionOutputSchema,
  // Reads the catalog built into this server: no Orca, no outside world.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  handle: describe,
});

/** The description of the command asked for. */
async function describe(call: ToolCall<Input>): Promise<DescriptionOutput> {
  const address = parseOperationInput(call.input.operation);
  const description = describeOperation(address);
  if (description === undefined) {
    throw new ToolError({
      code: "invalid_arguments",
      message:
        address.surface === "rpc"
          ? "This server has no catalog of rpc: operations; it reaches Orca through its CLI."
          : "No such command at the Orca release this server was built for. Call orca_search to find the command.",
      retryable: false,
    });
  }
  return toDescriptionOutput(description);
}
