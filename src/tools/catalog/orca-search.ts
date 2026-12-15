import { z } from "zod";
import { findBackendRefusal } from "../../catalog/backend-handling.js";
import { OPERATION_CLASSES, OPERATION_SURFACES } from "../../catalog/operation.js";
import {
  type CommandSearchResult,
  DEFAULT_SEARCH_LIMIT,
  findCommands,
  MAX_SEARCH_LIMIT,
  toCommandListing,
} from "../../catalog/search/command-search.js";
import { MAX_CURSOR_LENGTH, readPageStart } from "../../policy/access/item-pages.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { type FittedPage, fitPage, pageFields } from "../_shared/result-pages.js";

/** The tool's name. */
export const ORCA_SEARCH_TOOL_NAME = "orca_search";
/** The longest request accepted. */
export const MAX_SEARCH_QUERY_LENGTH = 512;

const InputSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(MAX_SEARCH_QUERY_LENGTH)
    .describe(
      'What you want to do, in plain words, for example "list worktrees" or "send a message to an agent".',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_SEARCH_LIMIT)
    .default(DEFAULT_SEARCH_LIMIT)
    .describe("The most commands and methods to return."),
  cursor: z
    .string()
    .max(MAX_CURSOR_LENGTH)
    .optional()
    .describe("The nextCursor of the previous page, with the same query and options."),
  includeHidden: z
    .boolean()
    .default(false)
    .describe("Include commands Orca keeps off its own help and discovery surfaces."),
  includeRefused: z
    .boolean()
    .default(false)
    .describe("Include commands this server always refuses."),
  includeMethods: z
    .boolean()
    .default(false)
    .describe(
      "Include Orca's runtime methods (rpc:), which reach what no CLI command does; a command still ranks above a method that matches as well.",
    ),
  surface: z
    .enum(OPERATION_SURFACES)
    .optional()
    .describe('Only CLI commands ("cli") or only runtime methods ("rpc"); both by default.'),
});

/** One command found. */
export const CommandMatchSchema = z.object({
  operation: z.string().describe("The address to pass to orca_describe and the run tools."),
  summary: z.string().describe("Orca's one-line summary, or why a runtime method has its class."),
  operationClass: z
    .enum(OPERATION_CLASSES)
    .nullable()
    .describe("The class of an ordinary call; arguments can raise it. Null when unclassified."),
  refusal: z
    .string()
    .optional()
    .describe(
      "Present only for a command this server refuses on every call (found with includeRefused): why, and what to use instead.",
    ),
});

const OutputSchema = z.object({
  commands: z
    .array(CommandMatchSchema)
    .describe("Best match first; a command ranks above a method that matches as well."),
  nextCursor: z
    .string()
    .optional()
    .describe("Present when more commands match: pass it as `cursor`."),
  omittedCount: z.number().int().optional(),
});

type Input = z.infer<typeof InputSchema>;
type Output = z.infer<typeof OutputSchema>;
/** One command found. */
type CommandMatch = z.infer<typeof CommandMatchSchema>;

const DESCRIPTION = [
  "Find Orca CLI commands, and with includeMethods its runtime methods (rpc:), for a task described in plain words, from the catalog of the Orca release this server was built for.",
  "Orca is a desktop app that runs coding agents in git worktrees; its CLI controls worktrees, terminals, agents, the browser, automations and more. Prefer a CLI command; use a runtime method for what no command does.",
  "Each result has the command's address, its summary and its class (read, message, write, exec, destructive, admin or self).",
  "Next, call orca_describe for its arguments, then orca_run_read or orca_run_write to run it. Results are paged: pass nextCursor back as cursor.",
].join(" ");

/** `orca_search`: commands for a request in words, best first, paged. Reaches no Orca. */
export const ORCA_SEARCH_TOOL = defineTool<Input, Output>({
  name: ORCA_SEARCH_TOOL_NAME,
  title: "Search Orca commands",
  description: DESCRIPTION,
  input: InputSchema,
  output: OutputSchema,
  // Reads the catalog built into this server: no Orca, no outside world.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  handle: search,
});

/** A result as this tool shows it: a command refused on every call says why and what to use instead. */
function toCommandMatch(result: CommandSearchResult): CommandMatch {
  const listing = toCommandListing(result);
  const refusal = result.surface === "cli" ? findBackendRefusal(result.name) : undefined;
  return refusal === undefined ? listing : { ...listing, refusal };
}

/** One page of the commands and methods that match. */
async function search(call: ToolCall<Input>): Promise<Output> {
  const { input, dependencies } = call;
  const options = {
    includeHidden: input.includeHidden,
    includeRefused: input.includeRefused,
    // Asking for methods only includes them.
    includeMethods: input.includeMethods || input.surface === "rpc",
  };
  // The cursor is bound to every option that changes the listing, the surface included.
  const query = {
    tool: ORCA_SEARCH_TOOL_NAME,
    query: input.query,
    ...options,
    surface: input.surface ?? "all",
  };
  const start = readPageStart(input.cursor, query);
  const items: CommandMatch[] = findCommands(input.query, options)
    .filter((result) => input.surface === undefined || result.surface === input.surface)
    .map(toCommandMatch);
  const render = (page: FittedPage<CommandMatch>): Output => ({
    commands: [...page.items],
    ...pageFields(page, query),
  });
  const limitBytes = dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES;
  return render(fitPage({ items, start, limit: input.limit, limitBytes, render }));
}
