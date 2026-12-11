import { z } from "zod";
import type { ClassificationLookup } from "../classification.js";
import { getClassificationLookup } from "../classification-lookup.js";
import type { CliCatalog } from "../cli-catalog.js";
import type { OperationClass } from "../operation.js";

/**
 * Merges the command list an installed Orca CLI prints (`orca agent-context --json`) with the
 * catalog pinned in this repository. Pure: it reads the parsed output it is given and runs nothing.
 *
 * A command the installed CLI has and the pin does not is `unclassified`: it gets no class, so it
 * needs the `full` tier. A command the pin has and the installed CLI does not is `unavailable`.
 * Orca leaves hidden commands and the entry points it runs before its parser out of
 * `agent-context` (`buildAgentContext` in `src/cli/discovery/agent-context.ts` at the pinned
 * commit), so their absence says nothing: they are `unlisted`, never `unavailable`.
 */

/** The `agent-context` schema version this merge reads. */
const AGENT_CONTEXT_SCHEMA_VERSION = 1;

/** The fields of one `agent-context` command the merge reads; others are ignored. */
const AgentContextCommandSchema = z.object({
  command: z.string().min(1),
  aliases: z.array(z.array(z.string().min(1))),
  summary: z.string(),
});

/** The fields of `agent-context --json` the merge reads; others are ignored. */
const AgentContextSchema = z.object({
  schemaVersion: z.literal(AGENT_CONTEXT_SCHEMA_VERSION),
  commands: z.array(AgentContextCommandSchema),
});

/** One command's standing on the installed CLI. */
export type InstalledStatus = "available" | "unclassified" | "unavailable" | "unlisted";

/** One command after the merge. */
export interface InstalledCommand {
  /** The canonical name: the pin's, or the installed CLI's when the pin lacks it. */
  readonly name: string;
  /** Its standing on the installed CLI. */
  readonly status: InstalledStatus;
  /** The installed CLI's summary, or the pin's when the installed CLI does not list it. */
  readonly summary: string;
  /** The pinned class; always undefined for an `unclassified` command. */
  readonly operationClass: OperationClass | undefined;
}

/** The merged list, sorted by name. */
export interface InstalledMerge {
  readonly commands: readonly InstalledCommand[];
}

/** An installed command with its name resolved against the pin. */
interface InstalledEntry {
  readonly pinnedName: string | undefined;
  readonly name: string;
  readonly summary: string;
}

/**
 * Reads `agent-context --json` output that has been parsed from JSON.
 *
 * @param value - The parsed output.
 * @returns The fields the merge reads.
 * @throws Error naming what does not fit, when it is not `agent-context` schema version 1.
 */
function readAgentContext(value: unknown): z.infer<typeof AgentContextSchema> {
  const parsed = AgentContextSchema.safeParse(value);
  if (!parsed.success) {
    const where = parsed.error.issues.map((issue) => issue.path.join(".") || "(root)");
    throw new Error(`Not agent-context schema v1 output; check ${[...new Set(where)].join(", ")}.`);
  }
  return parsed.data;
}

/** Resolves each installed command, and each of its aliases, against the pin. */
function resolveInstalled(pinned: CliCatalog, value: unknown): InstalledEntry[] {
  return readAgentContext(value).commands.map((entry) => {
    const paths = [entry.command, ...entry.aliases.map((alias) => alias.join(" "))];
    const match = paths.map((path) => pinned.findCommand(path)).find((command) => command);
    return { pinnedName: match?.name, name: entry.command, summary: entry.summary };
  });
}

/** The standing of a pinned command the installed CLI does not list. */
function absentStatus(pinned: CliCatalog, name: string): InstalledStatus {
  return pinned.findCommand(name)?.hidden === false ? "unavailable" : "unlisted";
}

/** An installed command after the merge: `available` when the pin has it, else `unclassified`. */
function mergeInstalled(entry: InstalledEntry, lookup: ClassificationLookup): InstalledCommand {
  const { pinnedName, summary } = entry;
  if (pinnedName === undefined) {
    return { name: entry.name, status: "unclassified", summary, operationClass: undefined };
  }
  const operationClass = lookup.lookup({ surface: "cli", name: pinnedName });
  return { name: pinnedName, status: "available", summary, operationClass };
}

/** Every pinned command and entry point the installed CLI does not list. */
function mergeAbsent(
  pinned: CliCatalog,
  listed: ReadonlySet<string>,
  lookup: ClassificationLookup,
): InstalledCommand[] {
  const names = [
    ...pinned.commands.map((command) => ({ name: command.name, summary: command.summary })),
    ...pinned.document.cli.preParserEntryPoints.map((entry) => ({ name: entry.name, summary: "" })),
  ];
  return names
    .filter((entry) => !listed.has(entry.name))
    .map((entry) => ({
      ...entry,
      status: absentStatus(pinned, entry.name),
      operationClass: lookup.lookup({ surface: "cli", name: entry.name }),
    }));
}

/** Orders by name, in code-unit order, the same everywhere. */
function compareByName(left: InstalledCommand, right: InstalledCommand): number {
  return Number(left.name > right.name) - Number(left.name < right.name);
}

/**
 * Merges an installed CLI's command list with the pinned catalog.
 *
 * @param pinned - The catalog at the pin.
 * @param agentContext - The installed CLI's `agent-context --json` output, parsed from JSON.
 * @param lookup - The classification to read; the checked-in table by default.
 * @returns Every pinned command, entry point and installed command, once, sorted by name.
 * @throws Error when the output is not `agent-context` schema version 1.
 */
export function mergeInstalledCatalog(
  pinned: CliCatalog,
  agentContext: unknown,
  lookup: ClassificationLookup = getClassificationLookup(),
): InstalledMerge {
  const installed = resolveInstalled(pinned, agentContext).map((entry) =>
    mergeInstalled(entry, lookup),
  );
  const listed = new Set(installed.map((command) => command.name));
  const merged = [...installed, ...mergeAbsent(pinned, listed, lookup)].sort(compareByName);
  // An installed command and one of its aliases listed apart resolve to one pinned name.
  const commands = merged.filter((command, index) => merged[index - 1]?.name !== command.name);
  return { commands };
}
