import { BACKEND_REFUSED_COMMANDS } from "../backend-handling.js";
import { getClassificationLookup } from "../classification-lookup.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import type { OperationClass } from "../operation.js";
import { buildLexicalIndex, type IndexedDocument, type LexicalIndex } from "./lexical-index.js";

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

/** What to search for and what to include. */
export interface CommandSearchOptions {
  /** How many results to return: 1 to {@link MAX_SEARCH_LIMIT}; {@link DEFAULT_SEARCH_LIMIT} by default. */
  readonly limit?: number;
  /** Include commands Orca keeps off its discovery surfaces. */
  readonly includeHidden?: boolean;
  /** Include commands the backend always refuses. */
  readonly includeRefused?: boolean;
}

/** One search result. */
export interface CommandSearchResult {
  /** The canonical command path. */
  readonly name: string;
  /** Orca's one-line summary; empty for an entry point Orca runs before its parser. */
  readonly summary: string;
  /** The class, or undefined when unclassified (it then needs the `full` tier). */
  readonly operationClass: OperationClass | undefined;
}

/** A command as the index and the filters see it. */
interface SearchableCommand extends IndexedDocument {
  readonly summary: string;
  readonly hidden: boolean;
  readonly refused: boolean;
}

/** The searchable commands and their index, for one catalog. */
type CommandSearchIndex = LexicalIndex<SearchableCommand>;

/** Each catalog's index, built on first use and dropped with the catalog. */
const INDEXES = new WeakMap<CliCatalog, CommandSearchIndex>();

/** Every command and pre-parser entry point of a catalog, as searchable entries. */
function searchableCommands(catalog: CliCatalog): SearchableCommand[] {
  const commands = catalog.commands.map((command) => ({
    name: command.name,
    fields: [
      { text: command.name, weight: NAME_WEIGHT },
      { text: command.aliases.join(" "), weight: ALIAS_WEIGHT },
      { text: command.summary, weight: SUMMARY_WEIGHT },
    ],
    summary: command.summary,
    hidden: command.hidden,
    refused: BACKEND_REFUSED_COMMANDS.includes(command.name),
  }));
  const entryPoints = catalog.document.cli.preParserEntryPoints.map((entry) => ({
    name: entry.name,
    fields: [{ text: entry.name, weight: NAME_WEIGHT }],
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
  const built = buildLexicalIndex(searchableCommands(catalog));
  INDEXES.set(catalog, built);
  return built;
}

/** The limit to apply: the caller's, kept within 1 and the maximum, or the default. */
function effectiveLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_SEARCH_LIMIT;
  }
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** True when the options let a command through. */
function isIncluded(command: SearchableCommand, options: CommandSearchOptions): boolean {
  const hiddenAllowed = !command.hidden || options.includeHidden === true;
  const refusedAllowed = !command.refused || options.includeRefused === true;
  return hiddenAllowed && refusedAllowed;
}

/**
 * Finds commands for a plain-language request with a local lexical index. The ranking is
 * deterministic: by score, ties broken by name. Hidden commands and those the backend always
 * refuses appear only when the options ask for them.
 *
 * @param query - What the caller wants to do, in words.
 * @param options - The limit and what to include.
 * @param catalog - The catalog to search; the generated one by default.
 * @returns The best matches, best first; none for a request with no matching word.
 * @example
 * searchCommands("list my worktrees", { limit: 3 });
 */
export function searchCommands(
  query: string,
  options: CommandSearchOptions = {},
  catalog: CliCatalog = getCliCatalog(),
): CommandSearchResult[] {
  const lookup = getClassificationLookup();
  return indexFor(catalog)
    .rank(query, MAX_QUERY_TERMS)
    .map((ranked) => ranked.document)
    .filter((command) => isIncluded(command, options))
    .slice(0, effectiveLimit(options.limit))
    .map((command) => ({
      name: command.name,
      summary: command.summary,
      operationClass: lookup.lookup({ surface: "cli", name: command.name }),
    }));
}
