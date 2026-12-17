/**
 * How `orca_search` and `orca_describe` show the installed Orca CLI's own command list beside the
 * pinned catalog: each `cli:` command's standing on the installed CLI, the commands only it lists,
 * and why it could not be read. Display only: classes, refusals and argument rules shown here are
 * the pinned catalog's, which is all the policy gate reads.
 */
import { z } from "zod";
import { INSTALLED_LIST_PROBLEMS } from "../../catalog/installed/agent-context.js";
import type { PinnedStanding } from "../../catalog/installed/installed-merge.js";
import { buildLexicalIndex, type LexicalIndex } from "../../catalog/search/lexical-index.js";
import type { Env } from "../../config/env.js";
import type { InstalledCatalogReader } from "../../policy/access/installed-cli/installed-catalog.js";
import type {
  InstalledCatalogView,
  InstalledOnlyEntry,
} from "../../policy/access/installed-cli/installed-view.js";
import { INSTALLED_LIST_PROBLEM_WORDS } from "../../policy/access/installed-cli/installed-words.js";

/** Chooses how the installed CLI's list is read; tests pass a fake that starts no process. */
export type InstalledCatalogReaderFactory = (env: Env) => InstalledCatalogReader;

/** Every standing a `cli:` entry can have on the installed CLI. */
export const INSTALLED_STATUSES = ["available", "unavailable", "unlisted", "unclassified"] as const;

/** What each standing means, for the output schemas. */
export const INSTALLED_STATUS_DESCRIPTION = [
  "The command's standing on the Orca CLI installed beside this server, which runs every cli: call:",
  "`available` (it lists the command),",
  "`unavailable` (it does not list it: a call would fail),",
  "`unlisted` (a hidden command or an entry point, which the CLI never lists: its absence says nothing),",
  "`unclassified` (only the installed CLI lists it: not in this server's catalog, so it has no class and no argument rules).",
  "Absent when the list was not compared; installedCli says why.",
].join(" ");

/** The comparison as a whole: whether it ran, and what was left out. */
export const InstalledCliSchema = z
  .object({
    compared: z
      .boolean()
      .describe(
        "False when the installed CLI's list could not be read: the catalog alone is shown.",
      ),
    version: z.string().optional().describe("The installed CLI's release, when it reported one."),
    problem: z
      .enum(INSTALLED_LIST_PROBLEMS)
      .optional()
      .describe("When not compared: why the list could not be read."),
    words: z.string().optional().describe("When not compared: what that means."),
    installedOnlyOmitted: z
      .number()
      .int()
      .optional()
      .describe("Commands only the installed CLI lists, past the most this server keeps."),
    droppedNames: z
      .number()
      .int()
      .optional()
      .describe("Names it listed that are not valid command names, dropped."),
  })
  .describe(
    "The Orca CLI installed beside this server, compared with this server's catalog. Classes and rules always come from the catalog.",
  );

/** The comparison as a whole. */
export type InstalledCliField = z.infer<typeof InstalledCliSchema>;

/** The comparison, with one `cli:` command's standing, for `orca_describe`. */
export const DescribedInstalledCliSchema = InstalledCliSchema.extend({
  status: z.enum(INSTALLED_STATUSES).optional().describe(INSTALLED_STATUS_DESCRIPTION),
  installedAs: z
    .string()
    .optional()
    .describe("For an available command the installed CLI lists under another name: that name."),
});

/** The comparison, with one command's standing. */
export type DescribedInstalledCli = z.infer<typeof DescribedInstalledCliSchema>;

/**
 * The comparison as a whole, for one output.
 *
 * @param view - The installed CLI's list as shown.
 * @returns Whether it was compared, the CLI's release, and what was left out; or why not.
 */
export function toInstalledCliField(view: InstalledCatalogView): InstalledCliField {
  const version = view.cliVersion === undefined ? {} : { version: view.cliVersion };
  if (!view.compared) {
    const words = INSTALLED_LIST_PROBLEM_WORDS[view.problem];
    return { compared: false, ...version, problem: view.problem, words };
  }
  return {
    compared: true,
    ...version,
    ...(view.installedOnlyBeyond === 0 ? {} : { installedOnlyOmitted: view.installedOnlyBeyond }),
    ...(view.droppedNames === 0 ? {} : { droppedNames: view.droppedNames }),
  };
}

/**
 * A pinned command's standing on the installed CLI, when the list was compared.
 *
 * @param view - The installed CLI's list as shown; `undefined` when the call did not read it.
 * @param name - The pinned command's canonical name, or an entry point's.
 * @returns The standing, or `undefined` when there is none to show.
 */
export function findPinnedStanding(
  view: InstalledCatalogView | undefined,
  name: string,
): PinnedStanding | undefined {
  return view?.compared ? view.standings.get(name) : undefined;
}

/**
 * The installed-only command a name or alias names.
 *
 * @param view - The installed CLI's list as shown.
 * @param name - Command words joined by single spaces.
 * @returns The command, or `undefined`.
 */
export function findInstalledOnly(
  view: InstalledCatalogView,
  name: string,
): InstalledOnlyEntry | undefined {
  if (!view.compared) {
    return undefined;
  }
  return (
    view.installedOnly.find((entry) => entry.name === name) ??
    view.installedOnly.find((entry) => entry.aliases.includes(name))
  );
}

/** What a match in an installed-only command's name counts, as in the catalog's index. */
const NAME_WEIGHT = 3;
/** What a match in one of its aliases counts, as in the catalog's index. */
const ALIAS_WEIGHT = 2;
/** The most terms of a request that are used, as in the catalog's index. */
const MAX_QUERY_TERMS = 32;

/** One installed-only command as a searchable document. */
interface InstalledOnlyDocument {
  readonly name: string;
  readonly fields: readonly { readonly text: string; readonly weight: number }[];
  readonly entry: InstalledOnlyEntry;
}

/** Each view's index of installed-only commands, built on first use and dropped with the view. */
const INDEXES = new WeakMap<readonly InstalledOnlyEntry[], LexicalIndex<InstalledOnlyDocument>>();

/** The index of a view's installed-only commands, by name and aliases only. */
function indexFor(entries: readonly InstalledOnlyEntry[]): LexicalIndex<InstalledOnlyDocument> {
  const cached = INDEXES.get(entries);
  if (cached !== undefined) {
    return cached;
  }
  const built = buildLexicalIndex(
    entries.map((entry) => ({
      name: entry.name,
      fields: [
        { text: entry.name, weight: NAME_WEIGHT },
        { text: entry.aliases.join(" "), weight: ALIAS_WEIGHT },
      ],
      entry,
    })),
  );
  INDEXES.set(entries, built);
  return built;
}

/**
 * The installed-only commands that match a request, best first. They are ranked by their names and
 * aliases alone, in an index of their own: the CLI's summary, which could say anything, never
 * ranks one, and the caller lists them after the catalog's own matches, so a CLI's list cannot pull
 * an unclassified command above a reviewed one.
 *
 * @param view - The installed CLI's list as shown.
 * @param query - The request in words.
 * @returns The matches; none when the list was not compared or has no installed-only command.
 */
export function searchInstalledOnly(
  view: InstalledCatalogView,
  query: string,
): InstalledOnlyEntry[] {
  if (!view.compared || view.installedOnly.length === 0) {
    return [];
  }
  return indexFor(view.installedOnly)
    .rank(query, MAX_QUERY_TERMS)
    .map((ranked) => ranked.document.entry);
}
