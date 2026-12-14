/**
 * HOW TO ADD A TOOL (the Orca side is in `policy/access/curated-operation.ts`; read it first).
 *
 * 1. Make a feature directory under `tools/` (for example `tools/terminals/`) and define the
 *    tool there with {@link defineTool}: its name (`orca_<noun>_<verb>`), a title, a description
 *    written for a model that has never seen Orca (end it with `UNTRUSTED_CONTENT_NOTE` when it
 *    returns machine text), a strict zod input schema, a zod output schema, all four annotations,
 *    and a handler.
 * 2. In the handler, resolve target names with `resolveTarget` / `resolveTargets`, call Orca with
 *    `callGated` / `fanOutGated` using `call.caller`, and turn a refused call into an error with
 *    `throw toolErrorFromRefusal(outcome)`. Throw a `ToolError` for any other failure the client
 *    should see; anything else becomes `internal` with a correlation id.
 * 3. Put every piece of text from the target under an `untrusted` key, through `toUntrustedText`.
 * 4. Bound every list: a `limit` with a named maximum, a `cursor` (`policy/access/item-pages.ts`)
 *    and `fitPage` (`result-pages.ts`), so a result never exceeds the output limit.
 * 5. Add the tool to `TOOL_REGISTRATIONS` in `tools/registry.ts`. The registry test checks the
 *    annotations and schemas. Test the handler through a hand-written fake `PolicyGate`.
 *
 * A tool that needs the person in the client to answer (only `orca_run_write`, to confirm a
 * destructive call) reads `call.clientInput` and returns a `ClientInputRequest`; every other tool
 * passes no `confirm` to the gate.
 */
import { randomUUID } from "node:crypto";
import type {
  CallToolResult,
  InputRequiredResult,
  McpServer,
  ServerContext,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { z } from "zod";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { redactText } from "../../redaction.js";
import { type ClientInput, ClientInputRequest, readClientInput } from "./client-input.js";
import type { ToolDependencies, ToolRegistration } from "./tool-context.js";
import { describeExpectedFailure, ToolError, toolErrorResult } from "./tool-error.js";
import { resultBytes, toolResult } from "./tool-result.js";

/** The four annotations every tool states. */
export type ToolHints = Required<
  Pick<ToolAnnotations, "readOnlyHint" | "destructiveHint" | "idempotentHint" | "openWorldHint">
>;

/** One call of a tool, as its handler sees it. */
export interface ToolCall<Input> {
  /** The arguments, already validated against the tool's input schema. */
  readonly input: Input;
  /** The server's dependencies for this caller. */
  readonly dependencies: ToolDependencies;
  /** The caller for gated calls: gate, auth, mode, this tool's name and the request's signal. */
  readonly caller: GatedCaller;
  /** Whether the client can show the person a prompt, and what it answered on this call. */
  readonly clientInput: ClientInput;
}

/** A tool: what clients see in `tools/list`, and the handler that answers `tools/call`. */
export interface ToolDefinition<Input, Output extends Record<string, unknown>> {
  /** The tool's name, `orca_<noun>` or `orca_<noun>_<verb>`. */
  readonly name: string;
  readonly title: string;
  /** Written for a model that has never seen Orca. */
  readonly description: string;
  /** A strict zod object schema of the arguments. */
  readonly input: z.ZodType<Input> & StandardSchemaWithJSON;
  /** A zod schema of the output, which is the result's `structuredContent`. */
  readonly output: z.ZodType<Output> & StandardSchemaWithJSON;
  readonly annotations: ToolHints;
  /**
   * Answers one call, or asks the client for input first with a `ClientInputRequest`. Throws a
   * `ToolError`, or a typed plumbing error, for a failure.
   */
  readonly handle: (call: ToolCall<Input>) => Promise<Output | ClientInputRequest>;
}

/** What a client sees for an unexpected failure. */
export const INTERNAL_ERROR_MESSAGE =
  "The tool failed unexpectedly. Quote the correlation id to the server's operator.";

/** The log message for an unexpected failure. */
export const TOOL_FAILURE_LOG_MESSAGE = "Tool call failed unexpectedly";

/** The most argument problems one `invalid_arguments` message lists. */
const MAX_LISTED_ISSUES = 5;

/**
 * Turns a tool definition into a registration. Registering only declares the tool: no Orca
 * call, no I/O.
 *
 * Arguments are validated by the handler rather than by the MCP SDK, so a bad argument gets the
 * tool's own `invalid_arguments` error instead of the SDK's plain text. The result's output is
 * checked against the output schema and the output limit before it is sent.
 *
 * @param definition - The tool.
 * @returns The registration for `TOOL_REGISTRATIONS`.
 */
export function defineTool<Input, Output extends Record<string, unknown>>(
  definition: ToolDefinition<Input, Output>,
): ToolRegistration {
  return (server, dependencies) => {
    const config = {
      title: definition.title,
      description: definition.description,
      inputSchema: withDeferredValidation(definition.input),
      outputSchema: definition.output,
      annotations: definition.annotations,
    };
    server.registerTool(definition.name, config, (args: unknown, context) =>
      runTool(definition, { args, dependencies, server, context }),
    );
  };
}

/** One `tools/call` as the SDK hands it over. */
interface Invocation {
  readonly args: unknown;
  readonly dependencies: ToolDependencies;
  readonly server: McpServer;
  readonly context: ServerContext;
}

/**
 * The input schema as the SDK sees it: the same JSON Schema in `tools/list`, but every value
 * passes, so validation happens in {@link runTool} and fails with the tool's own error shape.
 */
function withDeferredValidation(schema: StandardSchemaWithJSON): StandardSchemaWithJSON {
  const standard = schema["~standard"];
  return {
    "~standard": {
      version: standard.version,
      vendor: standard.vendor,
      jsonSchema: standard.jsonSchema,
      validate: (value: unknown) => ({ value }),
    },
  };
}

/**
 * Validates, handles and checks one call; never throws. A request for client input is returned
 * as it is: it holds no output, and the SDK answers the client with it.
 */
async function runTool<Input, Output extends Record<string, unknown>>(
  definition: ToolDefinition<Input, Output>,
  invocation: Invocation,
): Promise<CallToolResult | InputRequiredResult> {
  const { dependencies, server, context } = invocation;
  try {
    const input = parseInput<Input>(definition.input, invocation.args);
    const caller: GatedCaller = {
      gate: dependencies.gate,
      auth: dependencies.auth,
      mode: dependencies.mode,
      tool: definition.name,
      signal: context.mcpReq.signal,
    };
    const clientInput = readClientInput({ server, era: dependencies.era, context });
    const output = await definition.handle({ input, dependencies, caller, clientInput });
    if (output instanceof ClientInputRequest) {
      return output.result;
    }
    return checkedResult(definition, output, dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES);
  } catch (error) {
    return failureResult(error, definition.name, dependencies.logger);
  }
}

/** The validated arguments; a mismatch is the client's `invalid_arguments`. */
function parseInput<Input>(schema: z.ZodType<Input>, args: unknown): Input {
  // The SDK hands over `{}` when the client sent no arguments.
  const parsed = schema.safeParse(args);
  if (parsed.success) {
    return parsed.data;
  }
  throw new ToolError({
    code: "invalid_arguments",
    message: describeIssues(parsed.error.issues),
    retryable: false,
  });
}

/** One line naming each argument problem, with the schema's own wording. */
function describeIssues(issues: readonly z.core.$ZodIssue[]): string {
  const described = issues.slice(0, MAX_LISTED_ISSUES).map((issue) => {
    const path = issue.path.length === 0 ? "arguments" : issue.path.join(".");
    return `${path}: ${issue.message}`;
  });
  return redactText(`Invalid arguments. ${described.join("; ")}.`);
}

/** The result for an output, which must match the output schema and fit the output limit. */
function checkedResult<Output extends Record<string, unknown>>(
  definition: Pick<ToolDefinition<never, Output>, "name" | "output">,
  output: Output,
  limitBytes: number,
): CallToolResult {
  const parsed = definition.output.safeParse(output);
  if (!parsed.success) {
    throw new Error(`The output of ${definition.name} does not match its output schema.`);
  }
  const result = toolResult(parsed.data);
  if (resultBytes(result) > limitBytes) {
    throw new Error(`The result of ${definition.name} is larger than the output limit.`);
  }
  return result;
}

/** The error result for anything a handler threw; unexpected errors are logged with an id. */
function failureResult(error: unknown, tool: string, logger: Logger): CallToolResult {
  const expected = describeExpectedFailure(error);
  if (expected !== undefined) {
    return toolErrorResult(expected);
  }
  const correlationId = randomUUID();
  logger.error({ correlationId, tool, err: error }, TOOL_FAILURE_LOG_MESSAGE);
  return toolErrorResult({ code: "internal", message: INTERNAL_ERROR_MESSAGE, correlationId });
}
