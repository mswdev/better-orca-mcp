/**
 * Turns Orca's registered command specs into catalog entries. Pure: everything Orca decides
 * (allowed flags, remote-selection scope) comes from Orca's own functions in {@link OrcaModules}.
 */
import type { CliCommandEntry, CliFlag, LocalOnlyReason } from "../../src/catalog/catalog-entry.js";
import type { OrcaCommandSpec, OrcaModules } from "./orca-modules.js";

/** Separates command words in a name. */
const WORD_SEPARATOR = " ";

/** Commands Orca treats as local-only for a reason that is not in its spec. */
export interface LocalOnlyFindings {
  /** Command names whose handler module refuses a remote selection. */
  readonly refusing: ReadonlySet<string>;
  /** Command names Orca's entry point runs before the parser. */
  readonly preParser: ReadonlySet<string>;
}

/**
 * Compares strings by UTF-16 code unit, so the order never depends on the machine's locale.
 *
 * @param left - A string.
 * @param right - Another string.
 * @returns Negative, zero or positive, as `Array.prototype.sort` expects.
 */
export function compareCodeUnits(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/**
 * Builds every command entry, sorted by name.
 *
 * @param modules - Orca's registry.
 * @param findings - Local-only commands found in Orca's source text.
 * @returns The entries.
 */
export function buildCommandEntries(
  modules: OrcaModules,
  findings: LocalOnlyFindings,
): CliCommandEntry[] {
  return modules.commandSpecs
    .map((spec, order) => buildCommandEntry({ modules, findings, spec, order }))
    .sort((left, right) => compareCodeUnits(left.name, right.name));
}

/** What one entry is built from. */
interface EntryInput {
  readonly modules: OrcaModules;
  readonly findings: LocalOnlyFindings;
  readonly spec: OrcaCommandSpec;
  readonly order: number;
}

/** Builds one entry, with its keys in a fixed order. */
function buildCommandEntry(input: EntryInput): CliCommandEntry {
  const { spec } = input;
  return {
    surface: "cli",
    name: spec.path.join(WORD_SEPARATOR),
    aliases: (spec.aliases ?? []).map((alias) => alias.join(WORD_SEPARATOR)),
    order: input.order,
    summary: spec.summary,
    usage: spec.usage,
    notes: [...(spec.notes ?? [])],
    examples: [...(spec.examples ?? [])],
    argumentMode: spec.argumentMode ?? "parsed",
    flags: commandFlags(input.modules, spec),
    positionals: [...(spec.positionalArgs ?? [])],
    variadicPositional: spec.variadicPositional === true,
    hidden: spec.hidden === true,
    destructive: spec.destructive === true,
    browserPageTarget: spec.browserPageTarget === true,
    identityFlagRoles: identityRoles(spec),
    localOnly: localOnlyReasons(input),
  };
}

/**
 * The command's own flags: Orca's effective allowed flags without the global ones. A
 * passthrough command accepts none (Orca hands its arguments on untouched), but Orca's validator
 * still reads `allowedFlags`, so those are listed for it.
 */
function commandFlags(modules: OrcaModules, spec: OrcaCommandSpec): CliFlag[] {
  const globals = new Set(modules.globalFlags);
  const names =
    spec.argumentMode === "passthrough" ? spec.allowedFlags : modules.effectiveAllowedFlags(spec);
  return [...new Set(names)]
    .filter((name) => !globals.has(name))
    .sort(compareCodeUnits)
    .map((name) => ({
      name,
      takesValue: !isSwitch(modules, spec, name),
      repeatable: spec.repeatableFlags?.includes(name) === true,
    }));
}

/**
 * Whether a flag is a switch for this command: Orca's `isBooleanFlag` in
 * `src/cli/arguments/args.ts`. A command's `valueFlags` win over both boolean lists.
 */
export function isSwitch(modules: OrcaModules, spec: OrcaCommandSpec, flag: string): boolean {
  if (spec.valueFlags?.includes(flag) === true) {
    return false;
  }
  return modules.booleanFlags.has(flag) || spec.booleanFlags?.includes(flag) === true;
}

/** The identity flag roles, keyed `from` then `terminal`. */
function identityRoles(spec: OrcaCommandSpec): CliCommandEntry["identityFlagRoles"] {
  const roles = spec.identityFlagRoles ?? {};
  return {
    ...(roles.from === undefined ? {} : { from: toRole(roles.from) }),
    ...(roles.terminal === undefined ? {} : { terminal: toRole(roles.terminal) }),
  };
}

/** Narrows an identity role, failing on one the catalog does not know. */
function toRole(role: string): "caller" | "target" {
  if (role !== "caller" && role !== "target") {
    throw new Error("Orca has an identity flag role the catalog does not know.");
  }
  return role;
}

/** Every reason Orca treats the command as local-only, in a fixed order. */
function localOnlyReasons(input: EntryInput): LocalOnlyReason[] {
  const name = input.spec.path.join(WORD_SEPARATOR);
  const reasons: LocalOnlyReason[] = [];
  if (input.modules.ignoresRemoteSelection(input.spec.path)) {
    reasons.push("ignores-remote-selection");
  }
  if (input.findings.refusing.has(name)) {
    reasons.push("refuses-remote-selection");
  }
  if (input.findings.preParser.has(name)) {
    reasons.push("pre-parser");
  }
  return reasons;
}
