/**
 * The installed Orca CLI's command list as the catalog tools and the doctor reports show it: the
 * comparison with the pinned catalog, with every piece of the CLI's own text made safe to show.
 * Display only: nothing here is read by the policy gate, the argument checks, the secret-flag
 * masker or the resolver of the command Orca dispatches, which read the pinned catalog alone.
 */
import { resolveDispatchedCommand } from "../../../catalog/arguments/positional-resolution.js";
import { type CliCatalog, getCliCatalog } from "../../../catalog/cli-catalog.js";
import type {
  AgentContextReading,
  InstalledListProblem,
} from "../../../catalog/installed/agent-context.js";
import {
  type InstalledOnlyCommand,
  mergeInstalledCatalog,
  type PinnedStanding,
} from "../../../catalog/installed/installed-merge.js";
import { redactText } from "../../../redaction.js";
import { toUntrustedText } from "../untrusted-text.js";

/** What separates the words of a command name. */
const WORD_SEPARATOR = " ";

/** A command only the installed CLI lists, ready to show. */
export interface InstalledOnlyEntry {
  /** Its name, a valid `cli:` operation name the pinned catalog does not have. */
  readonly name: string;
  /** Its aliases that are valid names and name no pinned command. */
  readonly aliases: readonly string[];
  /**
   * The CLI's own summary, untrusted: redacted at the strict level and again as any machine text,
   * on one line and bounded (`toUntrustedText`). Empty when it printed none.
   */
  readonly untrustedSummary: string;
  /**
   * The pinned command the gate reads these words as, when a proper prefix of them names one: the
   * gate then refuses the name as written (`findFoldedCommand`).
   */
  readonly foldsInto?: string;
}

/** Which reading a view comes from, for binding a page cursor to one listing. */
export interface ViewStamp {
  /** Counts the readings of the process-wide cache; another number is another listing. */
  readonly snapshot: number;
  /** The installed CLI's release when it reported one, read just before the list. */
  readonly cliVersion?: string;
}

/** The list was read and compared with the pinned catalog. */
export interface ComparedView extends ViewStamp {
  readonly compared: true;
  /** Every pinned command and pre-parser entry point, by its canonical name. */
  readonly standings: ReadonlyMap<string, PinnedStanding>;
  /** Installed-only commands, sorted by name, bounded. */
  readonly installedOnly: readonly InstalledOnlyEntry[];
  /** Installed-only commands past the bound. */
  readonly installedOnlyBeyond: number;
  /** Names and aliases dropped because they are not valid `cli:` operation names. */
  readonly droppedNames: number;
}

/** The list could not be read: the pinned catalog is shown alone. */
export interface UncomparedView extends ViewStamp {
  readonly compared: false;
  readonly problem: InstalledListProblem;
}

/** The installed CLI's list as shown. */
export type InstalledCatalogView = ComparedView | UncomparedView;

/**
 * Builds the view from one reading.
 *
 * @param reading - The installed CLI's list, or why there is none.
 * @param stamp - The reading's snapshot number and the CLI's release.
 * @param catalog - The pinned catalog; the checked-in one by default.
 * @returns The comparison, or the problem.
 */
export function buildInstalledView(
  reading: AgentContextReading,
  stamp: ViewStamp,
  catalog: CliCatalog = getCliCatalog(),
): InstalledCatalogView {
  if (reading.status === "failed") {
    return { ...stamp, compared: false, problem: reading.problem };
  }
  const merge = mergeInstalledCatalog(catalog, reading.context);
  return {
    ...stamp,
    compared: true,
    standings: merge.standings,
    installedOnly: merge.installedOnly.map((command) => toInstalledOnlyEntry(command, catalog)),
    installedOnlyBeyond: merge.installedOnlyBeyond,
    droppedNames: merge.droppedNames,
  };
}

/**
 * One installed-only command, ready to show. Its summary is the CLI's text: it may hold anything,
 * so it is redacted at the strict level (which also takes `key=value` and bearer credentials)
 * before the content-level pass every machine text gets, and kept to one bounded line.
 */
function toInstalledOnlyEntry(
  command: InstalledOnlyCommand,
  catalog: CliCatalog,
): InstalledOnlyEntry {
  const folded = resolveDispatchedCommand(command.name.split(WORD_SEPARATOR), catalog);
  return {
    name: command.name,
    aliases: command.aliases,
    untrustedSummary: toUntrustedText(redactText(command.summary)),
    ...(folded === undefined ? {} : { foldsInto: folded.command.name }),
  };
}
