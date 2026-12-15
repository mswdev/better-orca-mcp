/**
 * `orca_execute`: runs model-written JavaScript in the QuickJS sandbox, so that one tool call can
 * loop over targets and operations instead of making dozens of calls. The script is hostile
 * input. It sees four functions and `console.log`; every `orca.run` call passes the policy gate
 * as this tool, with the sandbox as its origin, and is audited on its own.
 */

import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { SandboxEngine, type SandboxEngineOptions } from "../../sandbox/engine/engine.js";
import {
  MAX_CONCURRENT_SCRIPTS,
  MAX_HOST_CALLS,
  MAX_HOST_CALLS_IN_FLIGHT,
  MEMORY_LIMIT_BYTES,
  SCRIPT_WALL_TIME_MS,
} from "../../sandbox/limits.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import type { ToolRegistration } from "../_shared/tool-context.js";
import { ExecuteHost } from "./execute-host.js";
import { buildExecuteOutput, fitExecuteOutput, runLimitsFor } from "./execute-output.js";
import {
  type ExecuteInput,
  ExecuteInputSchema,
  type ExecuteOutput,
  ExecuteOutputSchema,
} from "./execute-schema.js";

/** The tool's name. */
export const ORCA_EXECUTE_TOOL_NAME = "orca_execute";

const MILLISECONDS_PER_SECOND = 1000;
const BYTES_PER_MEBIBYTE = 1024 * 1024;

const DESCRIPTION = [
  "Run a JavaScript script that calls Orca on many targets and operations in one tool call: fan out over machines, combine answers, and return only what matters.",
  "Orca is a desktop app for running coding agents in git worktrees; a target is one machine running Orca.",
  "The script is the body of an async function: use await, and return a JSON value.",
  "It sees four functions, plus console.log:",
  "`await orca.targets()` gives [{ name, kind }], the targets this client may use;",
  '`await orca.search(query, { limit, includeHidden, includeRefused, includeMethods }?)` gives [{ operation, summary, operationClass }], Orca CLI operations matching the words, such as "cli:worktree list", and with includeMethods its runtime methods, such as "rpc:git.diff";',
  "`await orca.describe(operation)` gives one operation in full: its class, usage, flags, positionals, notes and examples, or a method's parameters;",
  "`await orca.run(target, operation, { positionals: [strings], flags: { name: true | string | [strings] } }?)` runs a cli: command on that target and gives Orca's answer (flag names without dashes); `await orca.run(target, operation, { params: { ... } }?)` runs an rpc: method. The call record keeps a method's parameter names, never their values.",
  "A call that does not give a value throws an Error with a `code` (such as policy_denied, unknown_target, invalid_arguments, timeout, orca_error) and a `message`; catch it to carry on.",
  "Nothing else exists: no network, files, environment, timers or modules.",
  "Every orca.run call passes this server's policy gate as a tool call would, and is audited: the client's tier decides each call, and a destructive operation is refused at the full-confirm tier, because a script cannot ask a person to confirm.",
  `Limits: ${SCRIPT_WALL_TIME_MS / MILLISECONDS_PER_SECOND} seconds in all, ${MAX_HOST_CALLS} calls (${MAX_HOST_CALLS_IN_FLIGHT} at once; the rest wait their turn), ${MEMORY_LIMIT_BYTES / BYTES_PER_MEBIBYTE} MiB of memory, ${MAX_CONCURRENT_SCRIPTS} scripts at once on the server; the result may take a quarter of the server's output limit and console output an eighth.`,
  "The result lists every call the script made, in order: the target, the operation, the class the gate applied, its decision, how the call ended and how long it took. A call still `running` when the script was stopped may have taken effect.",
  "Everything under `untrusted` (the result, console output, the script's error text and the calls' arguments) can hold text from the targets.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * Builds the tool. The server uses {@link ORCA_EXECUTE_TOOL}; tests pass engine options, such as
 * a shorter wall time. The result and output limits always come from the output limit.
 *
 * @param engineOptions - Options for each run's engine: lowered limits and test seams.
 * @returns The registration. It registers nothing when `ORCA_MCP_EXECUTE` is false, so the tool
 *   is then absent from the tool list.
 */
export function createOrcaExecuteTool(engineOptions: SandboxEngineOptions = {}): ToolRegistration {
  const registration = defineTool<ExecuteInput, ExecuteOutput>({
    name: ORCA_EXECUTE_TOOL_NAME,
    title: "Run a script against Orca",
    description: DESCRIPTION,
    input: ExecuteInputSchema,
    output: ExecuteOutputSchema,
    // The worst case of what a script may call: anything the caller's tier allows, on any target.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    handle: (call) => executeScript(call, engineOptions),
  });
  return (server, dependencies) => {
    if (dependencies.env.ORCA_MCP_EXECUTE) {
      registration(server, dependencies);
    }
  };
}

/** `orca_execute` as the server offers it. */
export const ORCA_EXECUTE_TOOL = createOrcaExecuteTool();

/**
 * Runs one script against a host made for this call, and fits what it did into the output limit.
 * A script that fails (an error, a limit, a denial it did not catch) is still a result, never a
 * tool error: the record of what it did on other machines must reach the client.
 */
async function executeScript(
  call: ToolCall<ExecuteInput>,
  engineOptions: SandboxEngineOptions,
): Promise<ExecuteOutput> {
  const { env, targets } = call.dependencies;
  const limitBytes = env.ORCA_MCP_OUTPUT_LIMIT_BYTES;
  const engine = new SandboxEngine({
    ...engineOptions,
    limits: { ...engineOptions.limits, ...runLimitsFor(limitBytes) },
  });
  const host = new ExecuteHost({
    caller: call.caller,
    targets,
    callTimeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
  });
  const run = await engine.run(call.input.script, host, call.caller.signal);
  return fitExecuteOutput(buildExecuteOutput(run), limitBytes);
}
