import { PENDING_RPC_METHODS } from "../_shared/rpc-pending.js";
import { BACKEND_REFUSED_COMMANDS } from "../backend-handling.js";
import { getClassificationLookup } from "../classification-lookup.js";
import type { ClassificationEntry } from "../classification-row.js";
import { CLASSIFICATION_TABLE } from "../classification-table.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import {
  formatOperationAddress,
  type OperationClass,
  type OperationSurface,
} from "../operation.js";
import {
  buildLexicalIndex,
  type IndexedDocument,
  type LexicalIndex,
  type RankedDocument,
} from "./lexical-index.js";
import { toSearchTerms } from "./search-text.js";

/** What a match in a command's words counts. */
const NAME_WEIGHT = 3;
/** What a match in one of its aliases counts. */
const ALIAS_WEIGHT = 2;
/** What a match in its one-line summary counts. */
const SUMMARY_WEIGHT = 1;
/** Results returned when the caller names no limit. */
export const DEFAULT_SEARCH_LIMIT = 10;
/** The most results one search returns. */
export const MAX_SEARCH_LIMIT = 50;
/** The most terms of a request that are used; the rest are ignored. */
const MAX_QUERY_TERMS = 32;
/**
 * What a runtime method's score counts against a command's. Methods are ranked in their own index,
 * so commands keep the scores they had before methods were searchable; this discount then puts a
 * command above a method that matches about as well. Chosen against the evaluation: from 0.62 to
 * 0.65 every command case scores as it did without methods and every method-only case finds its
 * method in the first five.
 */
const METHOD_SCORE_FACTOR = 0.64;
/**
 * What the score of a method named like a command counts, such as `worktree.show` beside
 * `worktree show`: the command calls it, so the command answers the request first.
 */
const COMMAND_NAMED_METHOD_FACTOR = 0.3;
/**
 * Method families whose CLI commands leave the family name off: `orca click` calls
 * `browser.click`, and `orca tab list` calls `browser.tabList`.
 */
const TOP_LEVEL_COMMAND_FAMILIES: ReadonlySet<string> = new Set(["browser"]);
/** The prefix of a runtime method's address in the classification table. */
const RPC_PREFIX = "rpc:";
/** A lower-case letter or digit followed by a capital: where a camel-case method name splits. */
const CAMEL_CASE_BOUNDARY = /([a-z0-9])([A-Z])/g;
/**
 * Everything after the first clause of a method's class reason: the first says what the method
 * does, the rest why it has its class (links it follows, hooks it runs), words a request rarely
 * means.
 */
const AFTER_FIRST_CLAUSE = /;.*$/s;

/** Which commands a listing includes besides the ordinary ones. */
export interface CommandFilterOptions {
  /** Include commands Orca keeps off its discovery surfaces. */
  readonly includeHidden?: boolean;
  /** Include commands the backend always refuses. */
  readonly includeRefused?: boolean;
  /** Include runtime methods; a command still ranks above a method that matches as well. */
  readonly includeMethods?: boolean;
}

/** What to search for and what to include. */
export interface CommandSearchOptions extends CommandFilterOptions {
  /** How many results to return: 1 to {@link MAX_SEARCH_LIMIT}; {@link DEFAULT_SEARCH_LIMIT} by default. */
  readonly limit?: number;
}

/** One search result. */
export interface CommandSearchResult {
  /** The canonical command path, or the runtime method name. */
  readonly name: string;
  /** Whether it is a CLI command or a runtime method. */
  readonly surface: OperationSurface;
  /**
   * Orca's one-line summary; empty for an entry point Orca runs before its parser. A runtime method
   * has none, so it is the reason for the method's class, or empty while it is unclassified.
   */
  readonly summary: string;
  /** The class, or undefined when unclassified (it then needs the `full` tier). */
  readonly operationClass: OperationClass | undefined;
}

/** One command or method as a listing shows it to a client. */
export interface CommandListing {
  /** The address to describe or run it with, such as `cli:worktree list` or `rpc:git.diff`. */
  readonly operation: string;
  /** Orca's one-line summary, or a method's class reason. */
  readonly summary: string;
  /** The class, or null when unclassified (it then needs the `full` tier). */
  readonly operationClass: OperationClass | null;
}

/**
 * A search result as `orca_search` and the `orca://catalog/cli` resource show it.
 *
 * @param result - One search result.
 * @returns Its listing.
 */
export function toCommandListing(result: CommandSearchResult): CommandListing {
  return {
    operation: formatOperationAddress({ surface: result.surface, name: result.name }),
    summary: result.summary,
    operationClass: result.operationClass ?? null,
  };
}

/** A command or method as the index and the filters see it. */
export interface SearchableCommand extends IndexedDocument {
  /** Whether it is a CLI command or a runtime method. */
  readonly surface: OperationSurface;
  /** Orca's one-line summary, or a method's class reason; empty for a method with no class. */
  readonly summary: string;
  /** Whether Orca hides it from its own help. */
  readonly hidden: boolean;
  /** Whether the backend refuses it in every tier. */
  readonly refused: boolean;
}

/** Searchable commands or methods, in name order, and their index. */
interface CommandSearchIndex {
  readonly commands: readonly SearchableCommand[];
  readonly index: LexicalIndex<SearchableCommand>;
}

/** Each catalog's index, built on first use and dropped with the catalog. */
const INDEXES = new WeakMap<CliCatalog, CommandSearchIndex>();
/** The runtime methods' index, built on first use. */
let methodIndex: CommandSearchIndex | undefined;
/** Each catalog's command names and aliases as term keys, built on first use. */
const COMMAND_NAME_KEYS = new WeakMap<CliCatalog, ReadonlySet<string>>();

/** Every command and pre-parser entry point of a catalog, as searchable entries. */
function searchableCommands(catalog: CliCatalog): SearchableCommand[] {
  const commands = catalog.commands.map((command) => ({
    name: command.name,
    fields: [
      { text: command.name, weight: NAME_WEIGHT },
      { text: command.aliases.join(" "), weight: ALIAS_WEIGHT },
      { text: command.summary, weight: SUMMARY_WEIGHT },
    ],
    surface: "cli" as const,
    summary: command.summary,
    hidden: command.hidden,
    refused: BACKEND_REFUSED_COMMANDS.includes(command.name),
  }));
  const entryPoints = catalog.document.cli.preParserEntryPoints.map((entry) => ({
    name: entry.name,
    fields: [{ text: entry.name, weight: NAME_WEIGHT }],
    surface: "cli" as const,
    summary: "",
    hidden: false,
    refused: true,
  }));
  return [...commands, ...entryPoints];
}

/** The catalog's search index, built on first use. */
function indexFor(catalog: CliCatalog): CommandSearchIndex {
  const cached = INDEXES.get(catalog);
  if (cached) {
    return cached;
  }
  const built = indexInNameOrder(searchableCommands(catalog));
  INDEXES.set(catalog, built);
  return built;
}

/** Entries sorted by name, and their index. */
function indexInNameOrder(entries: SearchableCommand[]): CommandSearchIndex {
  const commands = entries.sort((left, right) => left.name.localeCompare(right.name));
  return { commands, index: buildLexicalIndex(commands) };
}

/** A method name as words: `git.taskFolderMemberDiff` reads `git task Folder Member Diff`. */
function methodWords(name: string): string {
  return name.replace(CAMEL_CASE_BOUNDARY, "$1 $2");
}

/**
 * A method's name as its CLI command says it: without the family for a family whose commands are
 * top-level, so `browser.click` reads as the `click` command it backs.
 */
function commandWordsOf(methodName: string): string {
  const [family = "", ...rest] = methodName.split(".");
  const spoken = TOP_LEVEL_COMMAND_FAMILIES.has(family) ? rest.join(".") : methodName;
  return methodWords(spoken);
}

/** The distinct search terms of a text, sorted: equal for names that say the same. */
function termKey(text: string): string {
  return [...new Set(toSearchTerms(text))].sort().join(" ");
}

/**
 * Every runtime method as a searchable entry: its name, as words, and the first clause of the
 * reason for its class, the only description the catalog has for it. The names come from the
 * classification table and the pending list, which together hold every method; a pending method,
 * which has no class, gets an empty summary. Every method has a class at the pin, so the pending
 * list is empty there until a new pin adds methods.
 *
 * @param table - The classification table; only its `rpc:` rows are read.
 * @param pending - The runtime methods with no class yet.
 * @returns One entry per method: the classified ones in table order, then the pending ones.
 */
export function searchableMethods(
  table: readonly ClassificationEntry[],
  pending: readonly string[],
): SearchableCommand[] {
  const rows = table.filter((row) => row.operation.startsWith(RPC_PREFIX));
  const reasons = new Map(rows.map((row) => [row.operation.slice(RPC_PREFIX.length), row.reason]));
  return [...reasons.keys(), ...pending].map((name) => {
    const reason = reasons.get(name) ?? "";
    const clause = reason.replace(AFTER_FIRST_CLAUSE, "");
    return {
      name,
      fields: [
        { text: methodWords(name), weight: NAME_WEIGHT },
        { text: clause, weight: SUMMARY_WEIGHT },
      ],
      surface: "rpc",
      summary: reason,
      hidden: false,
      refused: false,
    };
  });
}

/** The runtime methods' index, built on first use. */
function methodIndexFor(): CommandSearchIndex {
  methodIndex ??= indexInNameOrder(searchableMethods(CLASSIFICATION_TABLE, PENDING_RPC_METHODS));
  return methodIndex;
}

/** The term keys of a catalog's command names and aliases, built on first use. */
function commandNameKeysFor(catalog: CliCatalog): ReadonlySet<string> {
  const cached = COMMAND_NAME_KEYS.get(catalog);
  if (cached) {
    return cached;
  }
  const names = catalog.commands.flatMap((command) => [command.name, ...command.aliases]);
  const built = new Set(names.map(termKey));
  COMMAND_NAME_KEYS.set(catalog, built);
  return built;
}

/**
 * The methods that match a query, with their scores discounted against the commands'. The query's
 * camel-case words are split as the method names are, so a request that names a method finds it.
 */
function rankMethods(query: string, catalog: CliCatalog): RankedDocument<SearchableCommand>[] {
  const commandNames = commandNameKeysFor(catalog);
  return methodIndexFor()
    .index.rank(methodWords(query), MAX_QUERY_TERMS)
    .map((ranked) => {
      const isCommandNamed = commandNames.has(termKey(commandWordsOf(ranked.document.name)));
      const factor = isCommandNamed ? COMMAND_NAMED_METHOD_FACTOR : METHOD_SCORE_FACTOR;
      return { ...ranked, score: ranked.score * factor };
    });
}

/**
 * The included commands, and the methods when asked for, that match a query, best first. The best
 * command stays first, so a request a command answers finds that command first; the methods then
 * compete with the other commands, by discounted score, for the places after it.
 */
function rankAll(
  query: string,
  options: CommandFilterOptions,
  catalog: CliCatalog,
): RankedDocument<SearchableCommand>[] {
  const commands = indexFor(catalog)
    .index.rank(query, MAX_QUERY_TERMS)
    .filter((ranked) => isIncluded(ranked.document, options));
  if (options.includeMethods !== true) {
    return commands;
  }
  const [best, ...others] = commands;
  // A stable sort keeps a command ahead of a method with the same score.
  const merged = [...others, ...rankMethods(query, catalog)].sort(
    (left, right) => right.score - left.score,
  );
  return best ? [best, ...merged] : merged;
}

/** The limit to apply: the caller's, kept within 1 and the maximum, or the default. */
function effectiveLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_SEARCH_LIMIT;
  }
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** True when the options let a command through. */
function isIncluded(command: SearchableCommand, options: CommandFilterOptions): boolean {
  const hiddenAllowed = !command.hidden || options.includeHidden === true;
  const refusedAllowed = !command.refused || options.includeRefused === true;
  return hiddenAllowed && refusedAllowed;
}

/**
 * Every included command, then every method when asked for, in name order: the listing with no
 * request.
 */
function listAll(options: CommandFilterOptions, catalog: CliCatalog): SearchableCommand[] {
  const commands = indexFor(catalog).commands.filter((command) => isIncluded(command, options));
  if (options.includeMethods !== true) {
    return commands;
  }
  return [...commands, ...methodIndexFor().commands];
}

/**
 * Finds commands for a plain-language request with a local lexical index. The ranking is
 * deterministic: by score, ties broken by name. Hidden commands and those the backend always
 * refuses appear only when the options ask for them. Runtime methods appear only when the options
 * ask for them too, and then the best command, if any matches, stays first.
 *
 * @param query - What the caller wants to do, in words.
 * @param options - The limit and what to include.
 * @param catalog - The catalog to search; the generated one by default.
 * @returns The best matches, best first; none for a request with no matching word.
 * @example
 * searchCommands("list my worktrees", { limit: 3 });
 * searchCommands("show git blame for a file", { includeMethods: true });
 */
export function searchCommands(
  query: string,
  options: CommandSearchOptions = {},
  catalog: CliCatalog = getCliCatalog(),
): CommandSearchResult[] {
  return findCommands(query, options, catalog).slice(0, effectiveLimit(options.limit));
}

/**
 * Every command that matches a request, best first, or every command in name order when there is
 * no request: the one listing behind `orca_search` and the `orca://catalog/cli` resource. Hidden
 * commands, those the backend always refuses and runtime methods appear only when the options ask
 * for them; with no request, methods follow the commands.
 *
 * @param query - What the caller wants to do, in words; undefined to list every command.
 * @param options - What to include.
 * @param catalog - The catalog to read; the generated one by default.
 * @returns Every match, unbounded; the caller pages it.
 */
export function findCommands(
  query: string | undefined,
  options: CommandFilterOptions = {},
  catalog: CliCatalog = getCliCatalog(),
): CommandSearchResult[] {
  const lookup = getClassificationLookup();
  const candidates =
    query === undefined
      ? listAll(options, catalog)
      : rankAll(query, options, catalog).map((ranked) => ranked.document);
  return candidates.map((command) => ({
    name: command.name,
    surface: command.surface,
    summary: command.summary,
    operationClass: lookup.lookup({ surface: command.surface, name: command.name }),
  }));
}
