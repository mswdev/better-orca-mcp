import { z } from "zod";
import { describeMethod } from "../../catalog/describe/method-description.js";
import {
  describeOperation,
  type OperationDescription,
} from "../../catalog/describe/operation-description.js";
import {
  formatOperationAddress,
  type OperationAddress,
  parseOperationAddress,
} from "../../catalog/operation.js";
import { installedCatalogReader } from "../../policy/access/installed-cli/installed-catalog.js";
import type { InstalledCatalogView } from "../../policy/access/installed-cli/installed-view.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import type { ToolRegistration } from "../_shared/tool-context.js";
import { ToolError } from "../_shared/tool-error.js";
import {
  type DescriptionOutput,
  DescriptionOutputSchema,
  toDescriptionOutput,
  toInstalledOnlyDescriptionOutput,
  toMethodDescriptionOutput,
} from "./description-output.js";
import {
  findInstalledOnly,
  findPinnedStanding,
  type InstalledCatalogReaderFactory,
  toInstalledCliField,
} from "./installed-listing.js";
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
  "For a cli: command, installedCli says whether the Orca CLI installed beside this server has it; a command only that CLI lists is described as unclassified.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * Builds `orca_describe`.
 *
 * @param readerFor - How to read the installed CLI's list; the process-wide reader of
 *   `ORCA_CLI_PATH` by default, which runs `agent-context` rarely (`installedCatalogReader`).
 * @returns The registration.
 */
export function createOrcaDescribeTool(
  readerFor: InstalledCatalogReaderFactory = (env) => installedCatalogReader(env.ORCA_CLI_PATH),
): ToolRegistration {
  return defineTool<Input, DescriptionOutput>({
    name: ORCA_DESCRIBE_TOOL_NAME,
    title: "Describe an Orca command",
    description: DESCRIPTION,
    input: InputSchema,
    output: DescriptionOutputSchema,
    // Reads the catalog built into this server and the local Orca CLI's own command list: no Orca
    // runtime, no outside world.
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handle: (call) => describe(call, readerFor),
  });
}

/** `orca_describe`: one command as the catalog and the policy see it. Reaches no Orca runtime. */
export const ORCA_DESCRIBE_TOOL = createOrcaDescribeTool();

/** The description of the command or method asked for. */
async function describe(
  call: ToolCall<Input>,
  readerFor: InstalledCatalogReaderFactory,
): Promise<DescriptionOutput> {
  const address = parseOperationInput(call.input.operation);
  if (address.surface === "rpc") {
    const method = describeMethod(address.name);
    return method === undefined ? notFound("runtime method") : toMethodDescriptionOutput(method);
  }
  const installed = await readerFor(call.dependencies.env)();
  const description = describeOperation(address);
  if (description !== undefined) {
    return withInstalledStanding(description, installed);
  }
  return describeInstalledOnly(address, installed, call);
}

/** A pinned command's description, with its standing on the installed CLI. */
function withInstalledStanding(
  description: OperationDescription,
  installed: InstalledCatalogView,
): DescriptionOutput {
  const standing = findPinnedStanding(installed, parseOperationAddress(description.address).name);
  const installedAs =
    standing?.installedAs === undefined ? {} : { installedAs: standing.installedAs };
  const status = standing === undefined ? {} : { status: standing.status, ...installedAs };
  const installedCli = { ...toInstalledCliField(installed), ...status };
  return { ...toDescriptionOutput(description), installedCli };
}

/** A command only the installed CLI lists, or the error for a name neither has. */
function describeInstalledOnly(
  address: OperationAddress,
  installed: InstalledCatalogView,
  call: ToolCall<Input>,
): DescriptionOutput {
  const entry = findInstalledOnly(installed, address.name);
  if (entry === undefined) {
    // Past the kept installed-only commands the list was not read in full, so it may hold the name.
    return notFound("command", installed.compared && installed.installedOnlyBeyond === 0);
  }
  return toInstalledOnlyDescriptionOutput(entry, {
    requested: formatOperationAddress(address),
    mode: call.dependencies.mode,
    installedCli: toInstalledCliField(installed),
  });
}

/** The error for an operation the catalog lacks, and the installed CLI too when it was read. */
function notFound(kind: string, isAbsentFromInstalled = false): never {
  const installed = isAbsentFromInstalled ? " The installed Orca CLI does not list it either." : "";
  throw new ToolError({
    code: "invalid_arguments",
    message: `No such ${kind} at the Orca release this server was built for.${installed} Call orca_search to find one.`,
    retryable: false,
  });
}
