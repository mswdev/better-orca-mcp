/**
 * This server's fixed words about the installed Orca CLI's command list: why it could not be read,
 * what a command only it lists can do here, and the line the doctor reports show. The words never
 * quote the CLI.
 */
import type { InstalledListProblem } from "../../../catalog/installed/agent-context.js";
import type { TransportMode } from "../../tier.js";
import type { InstalledCatalogView, InstalledOnlyEntry } from "./installed-view.js";

/** What a reader shows instead, said after each problem. */
const PIN_ALONE = "so search and describe show this server's catalog alone.";

/** Why the list could not be read, and what that means, for each problem. */
export const INSTALLED_LIST_PROBLEM_WORDS: Readonly<Record<InstalledListProblem, string>> = {
  no_cli: `The Orca CLI could not be started to print its own command list, ${PIN_ALONE}`,
  not_started: `No process slot for the Orca CLI came in time to print its own command list, ${PIN_ALONE}`,
  timed_out: `The Orca CLI did not print its own command list (agent-context) in time, ${PIN_ALONE}`,
  too_large: `The Orca CLI's own command list (agent-context) was larger than this server reads, ${PIN_ALONE}`,
  failed: `The Orca CLI failed to print its own command list (agent-context), ${PIN_ALONE}`,
  not_json: `The Orca CLI's own command list (agent-context) was not JSON, ${PIN_ALONE}`,
  wrong_schema: `The Orca CLI's own command list is not agent-context schema version 1, the one this server reads, ${PIN_ALONE}`,
};

/** How every sentence about an installed-only command starts. */
const NOT_IN_CATALOG = "Listed by the installed Orca CLI, but not in this server's catalog";

/**
 * What this server does with a command only the installed CLI lists, as the policy gate decides it
 * from the pinned catalog: no class and no argument rules, so only the `full` tier runs it over
 * stdio, and nothing runs it over HTTP; and a name whose leading words are a pinned command is
 * refused as written.
 *
 * @param entry - The installed-only command.
 * @param mode - The caller's transport.
 * @returns One or two sentences.
 */
export function describeInstalledOnly(entry: InstalledOnlyEntry, mode: TransportMode): string {
  if (entry.foldsInto !== undefined) {
    return `${NOT_IN_CATALOG}. This server reads these words as cli:${entry.foldsInto} followed by positionals, so the policy gate refuses this name as written; it has no class or argument rules for the installed CLI's command.`;
  }
  const rules = "so it is unclassified and this server has no argument rules for it";
  if (mode === "http") {
    return `${NOT_IN_CATALOG}, ${rules}: over HTTP the policy gate refuses it in every tier.`;
  }
  return `${NOT_IN_CATALOG}, ${rules}: only the full tier may run it.`;
}

/** The installed CLI's list as the doctor reports show it. */
export type InstalledCliCheck =
  | {
      readonly compared: true;
      /** The CLI's release, when it reported one. */
      readonly version?: string;
      /** Visible pinned commands the installed CLI does not list: a call to one fails. */
      readonly unavailable: number;
      /** Commands it lists that the pinned catalog lacks (kept and beyond the bound). */
      readonly installedOnly: number;
      /** Names it lists that are not valid command names, dropped. */
      readonly droppedNames: number;
      readonly words: string;
    }
  | { readonly compared: false; readonly problem: InstalledListProblem; readonly words: string };

/** "1 command" or "3 commands"; "1 name" or "3 names". */
function countOf(count: number, noun: "command" | "name"): string {
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/** The sentences for a list that was compared. */
function comparisonWords(unavailable: number, installedOnly: number, dropped: number): string {
  const parts: string[] = [];
  if (unavailable > 0) {
    parts.push(
      `${countOf(unavailable, "command")} of this server's catalog ${unavailable === 1 ? "is" : "are"} missing from it, and a call to one fails.`,
    );
  }
  if (installedOnly > 0) {
    parts.push(
      `It lists ${countOf(installedOnly, "command")} this server's catalog lacks: unclassified, so only the full tier may run them, over stdio only.`,
    );
  }
  if (dropped > 0) {
    parts.push(
      `It listed ${countOf(dropped, "name")} that ${dropped === 1 ? "is not a valid command name" : "are not valid command names"}, dropped.`,
    );
  }
  if (parts.length === 0) {
    return "The installed Orca CLI's own command list matches this server's catalog.";
  }
  return `The installed Orca CLI's own command list differs from this server's catalog. ${parts.join(" ")} orca_search and orca_describe show which.`;
}

/**
 * The doctor reports' line about the installed CLI's list: what differs from the pinned catalog,
 * or, as a warning, why it could not be read. Neither makes the doctor fail.
 *
 * @param view - The installed CLI's list as shown.
 * @returns The check, with its words.
 */
export function checkInstalledCli(view: InstalledCatalogView): InstalledCliCheck {
  if (!view.compared) {
    const words = INSTALLED_LIST_PROBLEM_WORDS[view.problem];
    return { compared: false, problem: view.problem, words };
  }
  const unavailable = [...view.standings.values()].filter(
    (standing) => standing.status === "unavailable",
  ).length;
  const installedOnly = view.installedOnly.length + view.installedOnlyBeyond;
  return {
    compared: true,
    ...(view.cliVersion === undefined ? {} : { version: view.cliVersion }),
    unavailable,
    installedOnly,
    droppedNames: view.droppedNames,
    words: comparisonWords(unavailable, installedOnly, view.droppedNames),
  };
}
