import { z } from "zod";
import { findBackendRefusal } from "../../catalog/backend-handling.js";
import { OPERATION_CLASSES, OPERATION_SURFACES } from "../../catalog/operation.js";
import {
  type CommandFilterOptions,
  type CommandSearchResult,
  DEFAULT_SEARCH_LIMIT,
  findCommands,
  MAX_SEARCH_LIMIT,
  toCommandListing,
} from "../../catalog/search/command-search.js";
import { installedCatalogReader } from "../../policy/access/installed-cli/installed-catalog.js";
import type { InstalledCatalogView } from "../../policy/access/installed-cli/installed-view.js";
import { describeInstalledOnly } from "../../policy/access/installed-cli/installed-words.js";
import { MAX_CURSOR_LENGTH, readPageStart } from "../../policy/access/item-pages.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import type { TransportMode } from "../../policy/tier.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { type FittedPage, fitPage, pageFields } from "../_shared/result-pages.js";
import type { ToolRegistration } from "../_shared/tool-context.js";
import {
  findPinnedStanding,
  INSTALLED_STATUS_DESCRIPTION,
  INSTALLED_STATUSES,
  type InstalledCatalogReaderFactory,
  InstalledCliSchema,
  searchInstalledOnly,
  toInstalledCliField,
} from "./installed-listing.js";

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
  summary: z
    .string()
    .describe(
      "Orca's one-line summary at the pinned release; why a runtime method has its class; or, for a command only the installed CLI lists, what this server does with it.",
    ),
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
  installed: z.enum(INSTALLED_STATUSES).optional().describe(INSTALLED_STATUS_DESCRIPTION),
  installedAs: z
    .string()
    .optional()
    .describe("For an available command the installed CLI lists under another name: that name."),
  untrusted: z
    .object({ summary: z.string() })
    .optional()
    .describe("For a command only the installed CLI lists: that CLI's own summary, untrusted."),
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
  installedCli: InstalledCliSchema.optional().describe(
    "The Orca CLI installed beside this server, compared with this server's catalog; absent for a search of runtime methods only.",
  ),
});

type Input = z.infer<typeof InputSchema>;
type Output = z.infer<typeof OutputSchema>;
/** One command found. */
type CommandMatch = z.infer<typeof CommandMatchSchema>;

const DESCRIPTION = [
  "Find Orca CLI commands, and with includeMethods its runtime methods (rpc:), for a task described in plain words, from the catalog of the Orca release this server was built for.",
  "Orca is a desktop app that runs coding agents in git worktrees; its CLI controls worktrees, terminals, agents, the browser, automations and more. Prefer a CLI command; use a runtime method for what no command does.",
  "Each result has the command's address, its summary and its class (read, message, write, exec, destructive, admin or self).",
  "A cli: result also says whether the Orca CLI installed beside this server has it (`installed`); commands only that CLI lists come after the catalog's matches, unclassified.",
  "Next, call orca_describe for its arguments, then orca_run_read or orca_run_write to run it. Results are paged: pass nextCursor back as cursor.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * Builds `orca_search`.
 *
 * @param readerFor - How to read the installed CLI's list; the process-wide reader of
 *   `ORCA_CLI_PATH` by default, which runs `agent-context` rarely (`installedCatalogReader`).
 * @returns The registration.
 */
export function createOrcaSearchTool(
  readerFor: InstalledCatalogReaderFactory = (env) => installedCatalogReader(env.ORCA_CLI_PATH),
): ToolRegistration {
  return defineTool<Input, Output>({
    name: ORCA_SEARCH_TOOL_NAME,
    title: "Search Orca commands",
    description: DESCRIPTION,
    input: InputSchema,
    output: OutputSchema,
    // Reads the catalog built into this server and the local Orca CLI's own command list: no Orca
    // runtime, no outside world.
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handle: (call) => search(call, readerFor),
  });
}

/** `orca_search`: commands for a request in words, best first, paged. Reaches no Orca runtime. */
export const ORCA_SEARCH_TOOL = createOrcaSearchTool();

/** What a search shows about the installed CLI: its list, unless only methods are searched. */
type InstalledScope = InstalledCatalogView | undefined;

/**
 * A result as this tool shows it: a command refused on every call says why and what to use instead,
 * and a command says whether the installed CLI has it.
 */
function toCommandMatch(result: CommandSearchResult, installed: InstalledScope): CommandMatch {
  const listing = toCommandListing(result);
  if (result.surface !== "cli") {
    return listing;
  }
  const refusal = findBackendRefusal(result.name);
  const standing = findPinnedStanding(installed, result.name);
  return {
    ...listing,
    ...(refusal === undefined ? {} : { refusal }),
    ...(standing === undefined ? {} : { installed: standing.status }),
    ...(standing?.installedAs === undefined ? {} : { installedAs: standing.installedAs }),
  };
}

/** The commands only the installed CLI lists that match, after the catalog's own. */
function installedOnlyMatches(
  input: Input,
  installed: InstalledScope,
  mode: TransportMode,
): CommandMatch[] {
  if (installed === undefined) {
    return [];
  }
  return searchInstalledOnly(installed, input.query).map((entry) => ({
    operation: `cli:${entry.name}`,
    summary: describeInstalledOnly(entry, mode),
    operationClass: null,
    installed: "unclassified" as const,
    ...(entry.untrustedSummary === "" ? {} : { untrusted: { summary: entry.untrustedSummary } }),
  }));
}

/** The installed CLI's list, read unless the search is of runtime methods only. */
async function readInstalled(
  call: ToolCall<Input>,
  readerFor: InstalledCatalogReaderFactory,
): Promise<InstalledScope> {
  return call.input.surface === "rpc" ? undefined : await readerFor(call.dependencies.env)();
}

/** What changes the listing: the options, and the installed CLI's reading. */
interface ListingScope {
  readonly options: CommandFilterOptions;
  readonly installed: InstalledScope;
}

/** The listing's options, as the catalog's search takes them. */
function filterOptionsOf(input: Input): CommandFilterOptions {
  return {
    includeHidden: input.includeHidden,
    includeRefused: input.includeRefused,
    // Asking for methods only includes them.
    includeMethods: input.includeMethods || input.surface === "rpc",
  };
}

/**
 * What the cursor is bound to: every option that changes the listing, the surface and the installed
 * CLI's reading included, so a page is never cut from another listing.
 */
function pageQueryOf(input: Input, scope: ListingScope) {
  return {
    tool: ORCA_SEARCH_TOOL_NAME,
    query: input.query,
    ...scope.options,
    surface: input.surface ?? "all",
    // A listing without the comparison is the catalog's alone, whichever reading failed.
    installed: scope.installed?.compared === true ? scope.installed.snapshot : null,
  };
}

/** Every match: the catalog's, best first, then the installed CLI's own. */
function listMatches(input: Input, scope: ListingScope, mode: TransportMode): CommandMatch[] {
  return [
    ...findCommands(input.query, scope.options)
      .filter((result) => input.surface === undefined || result.surface === input.surface)
      .map((result) => toCommandMatch(result, scope.installed)),
    ...installedOnlyMatches(input, scope.installed, mode),
  ];
}

/** One page of the commands and methods that match. */
async function search(
  call: ToolCall<Input>,
  readerFor: InstalledCatalogReaderFactory,
): Promise<Output> {
  const { input, dependencies } = call;
  const scope = {
    options: filterOptionsOf(input),
    installed: await readInstalled(call, readerFor),
  };
  const query = pageQueryOf(input, scope);
  const start = readPageStart(input.cursor, query);
  const items = listMatches(input, scope, dependencies.mode);
  const installedCli =
    scope.installed === undefined ? {} : { installedCli: toInstalledCliField(scope.installed) };
  const render = (page: FittedPage<CommandMatch>): Output => ({
    commands: [...page.items],
    ...pageFields(page, query),
    ...installedCli,
  });
  const limitBytes = dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES;
  return render(fitPage({ items, start, limit: input.limit, limitBytes, render }));
}
