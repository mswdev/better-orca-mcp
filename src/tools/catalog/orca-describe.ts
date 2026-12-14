import { z } from "zod";
import { describeMethod } from "../../catalog/describe/method-description.js";
import { describeOperation } from "../../catalog/describe/operation-description.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { ToolError } from "../_shared/tool-error.js";
import {
  type DescriptionOutput,
  DescriptionOutputSchema,
  toDescriptionOutput,
  toMethodDescriptionOutput,
} from "./description-output.js";
import { parseOperationInput, RunInputSchema } from "./run-command.js";

/** The tool's name. */
export const ORCA_DESCRIBE_TOOL_NAME = "orca_describe";

const InputSchema = z.strictObject({
  operation: RunInputSchema.shape.operation.describe(
    'The command or runtime method, as orca_search names it, for example "cli:worktree rm" or "rpc:git.diff". An alias resolves to its command.',
  ),
});

type Input = z.infer<typeof InputSchema>;

const DESCRIPTION = [
  "Describe one Orca CLI command before running it: its usage, positional arguments, flags and how each is written, Orca's notes and examples,",
  "its class and why, which flags keep that class and which raise it, the flags this server sets or refuses, the flags that open a path on this server's machine,",
  "and facts the class does not show. For a runtime method (rpc:), its parameters' JSON Schema and what this server refuses, sets or lets each parameter reach.",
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

/** The description of the command or method asked for. */
async function describe(call: ToolCall<Input>): Promise<DescriptionOutput> {
  const address = parseOperationInput(call.input.operation);
  if (address.surface === "rpc") {
    const method = describeMethod(address.name);
    return method === undefined ? notFound("runtime method") : toMethodDescriptionOutput(method);
  }
  const description = describeOperation(address);
  return description === undefined ? notFound("command") : toDescriptionOutput(description);
}

/** The error for an operation the catalog lacks. */
function notFound(kind: string): never {
  throw new ToolError({
    code: "invalid_arguments",
    message: `No such ${kind} at the Orca release this server was built for. Call orca_search to find one.`,
    retryable: false,
  });
}
