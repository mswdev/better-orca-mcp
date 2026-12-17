import type { CliCatalog } from "../cli-catalog.js";
import { isValidOperationAddress } from "../operation.js";
import type { AgentContext, AgentContextCommand } from "./agent-context.js";

/**
 * Compares the command list an installed Orca CLI prints (`orca agent-context --json`) with the
 * catalog pinned in this repository, for display only. Pure: it reads the list it is given and
 * runs nothing. Nothing here gives a class, an argument rule or a command resolution: the policy
 * gate reads the pinned catalog alone, and a command only the installed CLI lists stays
 * unclassified there.
 *
 * - A pinned command the installed CLI lists, by its name or (renamed) by one of its aliases, is
 *   `available`.
 * - A visible pinned command it does not list is `unavailable`: a call would fail.
 * - Orca leaves hidden commands and the entry points it runs before its parser out of
 *   `agent-context` (`buildAgentContext` in `src/cli/discovery/agent-context.ts` at the pinned
 *   commit), so their absence says nothing: they are `unlisted`, never `unavailable`.
 * - A command the pin does not have is installed-only.
 *
 * Every name and alias from the CLI is used only if it is a valid `cli:` operation name; the
 * others are dropped and counted. The installed CLI's summary of a pinned command is dropped in
 * favour of the pin's, which was reviewed; only an installed-only command keeps its own.
 */

/** The most installed-only commands kept; the rest are counted. */
export const MAX_INSTALLED_ONLY_COMMANDS = 100;

/** A pinned command's standing on the installed CLI. */
export type PinnedStatus = "available" | "unavailable" | "unlisted";

/** One pinned command or entry point, as the installed CLI lists it. */
export interface PinnedStanding {
  readonly status: PinnedStatus;
  /** For an `available` command the installed CLI lists under another name: that name. */
  readonly installedAs?: string;
}

/** A command only the installed CLI lists, with names that passed the check. */
export interface InstalledOnlyCommand {
  readonly name: string;
  /** Its aliases that are valid names and name no pinned command. */
  readonly aliases: readonly string[];
  /** The CLI's own summary, as printed: untrusted, unbounded text. */
  readonly summary: string;
}

/** The comparison. */
export interface InstalledMerge {
  /** Every pinned command and pre-parser entry point, by its canonical name. */
  readonly standings: ReadonlyMap<string, PinnedStanding>;
  /** Installed-only commands, sorted by name, at most {@link MAX_INSTALLED_ONLY_COMMANDS}. */
  readonly installedOnly: readonly InstalledOnlyCommand[];
  /** Installed-only commands past the bound. */
  readonly installedOnlyBeyond: number;
  /** Names and aliases dropped because they are not valid `cli:` operation names. */
  readonly droppedNames: number;
}

/** A listed command whose name passed the check. */
interface CheckedCommand {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly summary: string;
}

/** Where the comparison writes the pinned commands' standings. */
type Standings = Map<string, PinnedStanding>;

/** True for a valid `cli:` operation name, as the gate checks one. */
function isCliName(name: string): boolean {
  return isValidOperationAddress({ surface: "cli", name });
}

/** One command with its invalid aliases dropped, or `undefined` when its own name is invalid. */
function checkCommand(command: AgentContextCommand): CheckedCommand | undefined {
  if (!isCliName(command.command)) {
    return undefined;
  }
  const aliases = command.aliases.map((words) => words.join(" ")).filter(isCliName);
  return { name: command.command, aliases, summary: command.summary };
}

/** How many names one listed command loses to the check. */
function droppedNamesOf(command: AgentContextCommand, checked: CheckedCommand | undefined): number {
  return checked === undefined ? 1 : command.aliases.length - checked.aliases.length;
}

/** The commands whose names pass the check, and how many names were dropped. */
function checkNames(commands: readonly AgentContextCommand[]) {
  let dropped = 0;
  const checked: CheckedCommand[] = [];
  for (const command of commands) {
    const result = checkCommand(command);
    dropped += droppedNamesOf(command, result);
    if (result !== undefined) {
      checked.push(result);
    }
  }
  return { checked, dropped };
}

/** The canonical pinned name a name gives: a command's (for an alias too), or an entry point's. */
function pinnedNameOf(pinned: CliCatalog, name: string): string | undefined {
  return pinned.findCommand(name)?.name ?? pinned.findPreParserEntryPoint(name)?.name;
}

/** Marks the pinned commands listed by their own words; returns the listed commands left over. */
function matchByName(
  pinned: CliCatalog,
  checked: readonly CheckedCommand[],
  standings: Standings,
): CheckedCommand[] {
  return checked.filter((command) => {
    const key = pinnedNameOf(pinned, command.name);
    if (key === undefined) {
      return true;
    }
    // A listing under the pinned name itself wins over one under a pinned alias.
    if (!standings.has(key) || key === command.name) {
      const installedAs = key === command.name ? {} : { installedAs: command.name };
      standings.set(key, { status: "available", ...installedAs });
    }
    return false;
  });
}

/**
 * Marks a pinned command not yet listed when a listed command answers to its words through an
 * alias: the command was renamed. Returns the listed commands left over.
 */
function matchByAlias(
  pinned: CliCatalog,
  unmatched: readonly CheckedCommand[],
  standings: Standings,
): CheckedCommand[] {
  return unmatched.filter((command) => {
    const key = command.aliases
      .map((alias) => pinnedNameOf(pinned, alias))
      .find((name) => name !== undefined && !standings.has(name));
    if (key === undefined) {
      return true;
    }
    standings.set(key, { status: "available", installedAs: command.name });
    return false;
  });
}

/** Marks every pinned command and entry point the installed CLI does not list. */
function markAbsent(pinned: CliCatalog, standings: Standings): void {
  for (const command of pinned.commands) {
    if (!standings.has(command.name)) {
      standings.set(command.name, { status: command.hidden ? "unlisted" : "unavailable" });
    }
  }
  for (const entry of pinned.document.cli.preParserEntryPoints) {
    if (!standings.has(entry.name)) {
      standings.set(entry.name, { status: "unlisted" });
    }
  }
}

/** Orders by name, in code-unit order, the same everywhere. */
function compareByName(left: CheckedCommand, right: CheckedCommand): number {
  return Number(left.name > right.name) - Number(left.name < right.name);
}

/** The installed-only commands, once each by name, sorted, without aliases naming pinned ones. */
function toInstalledOnly(pinned: CliCatalog, unmatched: readonly CheckedCommand[]) {
  const sorted = [...unmatched].sort(compareByName);
  const unique = sorted.filter((command, index) => sorted[index - 1]?.name !== command.name);
  const commands = unique.map((command) => ({
    name: command.name,
    aliases: command.aliases.filter((alias) => pinnedNameOf(pinned, alias) === undefined),
    summary: command.summary,
  }));
  const kept = commands.slice(0, MAX_INSTALLED_ONLY_COMMANDS);
  return { kept, beyond: commands.length - kept.length };
}

/**
 * Compares an installed CLI's command list with the pinned catalog.
 *
 * @param pinned - The catalog at the pin.
 * @param context - The installed CLI's list (`parseAgentContext`).
 * @returns Every pinned command's standing, the installed-only commands and the dropped names.
 * @example
 * mergeInstalledCatalog(getCliCatalog(), context).standings.get("worktree list")
 * // { status: "available" }
 */
export function mergeInstalledCatalog(pinned: CliCatalog, context: AgentContext): InstalledMerge {
  const { checked, dropped } = checkNames(context.commands);
  const standings: Standings = new Map();
  const unmatched = matchByAlias(pinned, matchByName(pinned, checked, standings), standings);
  markAbsent(pinned, standings);
  const { kept, beyond } = toInstalledOnly(pinned, unmatched);
  return {
    standings,
    installedOnly: kept,
    installedOnlyBeyond: beyond,
    droppedNames: dropped,
  };
}
