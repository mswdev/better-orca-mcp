/**
 * Fakes for the installed Orca CLI's command list: the recorded `agent-context` output, drifted
 * and hostile variants of it, and readers that start no process.
 */
import {
  type AgentContext,
  type AgentContextCommand,
  type InstalledListProblem,
  parseAgentContext,
} from "../catalog/installed/agent-context.js";
import recorded from "../catalog/installed/fixtures/agent-context-1.4.302.json" with {
  type: "json",
};
import type { InstalledCatalogReader } from "../policy/access/installed-cli/installed-catalog.js";
import {
  buildInstalledView,
  type InstalledCatalogView,
} from "../policy/access/installed-cli/installed-view.js";

/** The CLI release the fakes report. */
export const FAKE_CLI_VERSION = "1.4.303";

/**
 * The output recorded from the pinned release's CLI, parsed as the probe parses it.
 *
 * @returns A fresh copy.
 */
export function recordedAgentContext(): AgentContext {
  const context = parseAgentContext(structuredClone(recorded));
  if (context === undefined) {
    throw new Error("the recorded agent-context fixture must parse");
  }
  return context;
}

/** How to change the recorded list. */
export interface ListDrift {
  /** Commands to add. */
  readonly add?: readonly AgentContextCommand[];
  /** Names of recorded commands to leave out. */
  readonly drop?: readonly string[];
}

/**
 * The recorded list, changed.
 *
 * @param drift - Commands to add and to leave out.
 * @returns The changed list.
 */
export function driftedAgentContext(drift: ListDrift): AgentContext {
  const context = recordedAgentContext();
  const dropped = new Set(drift.drop ?? []);
  const kept = context.commands.filter((command) => !dropped.has(command.command));
  return { ...context, commands: [...kept, ...(drift.add ?? [])] };
}

/**
 * One listed command.
 *
 * @param command - Its name.
 * @param summary - Its summary.
 * @param aliases - Its aliases, each as words.
 * @returns The command as `agent-context` lists it.
 */
export function listedCommand(
  command: string,
  summary = "A command",
  aliases: string[][] = [],
): AgentContextCommand {
  return { command, aliases, summary };
}

/**
 * The view of a list, as the process-wide cache builds it.
 *
 * @param context - The list.
 * @returns The compared view, stamped with {@link FAKE_CLI_VERSION}.
 */
export function viewOf(context: AgentContext): InstalledCatalogView {
  return buildInstalledView(
    { status: "read", context },
    { snapshot: 1, cliVersion: FAKE_CLI_VERSION },
  );
}

/**
 * The view of a list that could not be read.
 *
 * @param problem - Why.
 * @returns The view.
 */
export function failedView(problem: InstalledListProblem): InstalledCatalogView {
  return buildInstalledView({ status: "failed", problem }, { snapshot: 1 });
}

/**
 * A reader that answers with one view and counts its calls.
 *
 * @param view - The view; the recorded list's by default.
 * @returns The reader, and how many times it was called.
 */
export function fakeInstalledReader(view: InstalledCatalogView = viewOf(recordedAgentContext())): {
  readonly read: InstalledCatalogReader;
  readonly calls: () => number;
} {
  let calls = 0;
  return {
    read: async () => {
      calls += 1;
      return view;
    },
    calls: () => calls,
  };
}
