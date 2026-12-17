import type { CliCommandEntry } from "../catalog-entry.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import type { CatalogCliArguments, CatalogFlagValue } from "./argument-validation.js";
import { positionalFlagNames } from "./positional-resolution.js";
import { findSecretFlags, type SecretPart } from "./secret-flags.js";

/**
 * Reads a CLI call's arguments as Orca's parser would (`parseArgs` in `src/cli/arguments/args.ts`,
 * pinned commit) to find the values of its secret flags (`SECRET_FLAGS`), so the policy gate can
 * keep them out of the audit record, the confirmation prompt and the call's own answer. Where this
 * reading and Orca's could differ, it takes more as secret, never less:
 *
 * - the secret flags are those of every command the call could run: each known command that a
 *   prefix of its name is (Orca dispatches the longest and reads the name's other words as
 *   positionals, so `cli:bot tools connect github` has `--finish`), and each one its words extend
 *   that into (Orca reads every argument that does not start with `--` as a command word or a
 *   positional, except one a bare flag before it takes as its value, so the words are read both
 *   with and without those), so `cli:set` with the positional `credentials` has `--pass`;
 * - a flag's value is read whole or item by item when it is a list (a repeated flag);
 * - a positional fills a flag by its place (Orca maps positionals to flags in order);
 * - a positional that starts with `--`, which the gate refuses but may record, is read as Orca
 *   would read it: `--pass=x` keeps its name and loses `x`, and a bare `--pass` takes the
 *   positional after it, unless that one starts with `--`.
 *
 * Orca has no short flags and compares flag names exactly, so no other spelling names one.
 */

/** Orca's flag prefix: an argument that starts with it is a flag. */
const FLAG_PREFIX = "--";
/** What separates the words of a command name. */
const COMMAND_WORD_SEPARATOR = " ";
/** What separates a flag's name from its value in one argument, and an answer's key from its value. */
const ASSIGNMENT = "=";

/** A CLI call as the readers here take it: the command it names and its arguments. */
export interface SecretArgumentCall<Args extends CatalogCliArguments> {
  /** The command the operation names, such as `cookie set`; an alias is read as its command. */
  readonly command: string;
  /** Its positionals and flags. */
  readonly args: Args;
}

/** Gives the text to put in place of one secret part. */
type SecretReplacer = (secret: string) => string;

/** A word Orca could read as part of the command path: one of the name's, or a positional. */
interface CommandWord {
  readonly text: string;
  /** The positional's place; none for a word of the operation's name, which no reader rewrites. */
  readonly place?: number;
}

/** One command the call could run, and the words after its path: its positionals. */
interface CandidateCommand {
  readonly command: CliCommandEntry;
  readonly rest: readonly CommandWord[];
}

/** What one call holds in secret: the secret flags by name, and positionals that are values. */
interface SecretPlan {
  readonly secrets: ReadonlyMap<string, SecretPart>;
  readonly values: ReadonlyMap<number, SecretPart>;
}

/**
 * The call's arguments with the secret part of every secret value replaced by a marker. The flags'
 * names, every other argument and their order stay as they are.
 *
 * @param call - The command the operation names, and the call's arguments.
 * @param marker - What each secret part becomes.
 * @param catalog - The pinned CLI catalog; the checked-in one by default.
 * @returns A copy of the arguments; the input is not modified.
 * @example
 * maskSecretArguments({ command: "set credentials", args }, "[redacted]")
 * // flags { user: "ann", pass: "[redacted]" }
 */
export function maskSecretArguments<Args extends CatalogCliArguments>(
  call: SecretArgumentCall<Args>,
  marker: string,
  catalog: CliCatalog = getCliCatalog(),
): Args {
  return rewriteSecrets(call, () => marker, catalog);
}

/**
 * The secret parts of a call's secret values, in the order the arguments hold them.
 *
 * @param call - The command the operation names, and the call's arguments.
 * @param catalog - The pinned CLI catalog; the checked-in one by default.
 * @returns Each secret part, empty ones included; the caller decides which to remove.
 */
export function findSecretArgumentValues(
  call: SecretArgumentCall<CatalogCliArguments>,
  catalog: CliCatalog = getCliCatalog(),
): string[] {
  const found: string[] = [];
  rewriteSecrets(
    call,
    (secret) => {
      found.push(secret);
      return secret;
    },
    catalog,
  );
  return found;
}

/** The arguments with each secret part replaced as `replace` says. */
function rewriteSecrets<Args extends CatalogCliArguments>(
  call: SecretArgumentCall<Args>,
  replace: SecretReplacer,
  catalog: CliCatalog,
): Args {
  const { args } = call;
  const candidates = commandWordReadings(args.positionals).flatMap((words) =>
    candidateCommands(call, words, catalog),
  );
  const secrets = secretFlagsOf(candidates);
  if (secrets.size === 0) {
    return args;
  }
  const values = mergeParts([
    ...filledPlaces(candidates, secrets),
    ...bareFlagValuePlaces(args.positionals, secrets),
  ]);
  const plan: SecretPlan = { secrets, values };
  const positionals = args.positionals.map((token, place) =>
    rewritePositional({ token, place, plan }, replace),
  );
  return { ...args, positionals, flags: rewriteFlags(args.flags, secrets, replace) };
}

/**
 * The places of the positionals Orca could read as command words or positionals, two ways: every
 * one that is not a flag, and those less each one a bare flag before it would take as its value.
 */
function commandWordReadings(positionals: readonly string[]): number[][] {
  const words = positionals.flatMap((token, place) => (isFlag(token) ? [] : [place]));
  const taken = new Set(
    words.filter((place) => {
      const before = positionals[place - 1];
      return before !== undefined && isFlag(before) && !before.includes(ASSIGNMENT);
    }),
  );
  return [words, words.filter((place) => !taken.has(place))];
}

/** True for an argument Orca reads as a flag. */
function isFlag(token: string): boolean {
  return token.startsWith(FLAG_PREFIX);
}

/**
 * Every catalog command that a prefix of the name's words followed by the command words is. Orca
 * dispatches the longest such prefix (the rule of the backend's `dispatchedCommandOf`), so
 * `cli:bot tools connect github` runs `bot tools connect` with `github` as its first positional;
 * every known prefix is read, so a reading that differs from Orca's takes more, never less.
 */
function candidateCommands(
  call: SecretArgumentCall<CatalogCliArguments>,
  places: readonly number[],
  catalog: CliCatalog,
): CandidateCommand[] {
  const words: CommandWord[] = [
    ...call.command.split(COMMAND_WORD_SEPARATOR).map((text) => ({ text })),
    ...places.map((place) => ({ text: call.args.positionals[place], place })),
  ];
  // No command is longer than the catalog's longest name, so longer prefixes never name one: the
  // reading stops there, and a call with many positionals costs no more than one with a few.
  const lengths = Math.min(words.length, longestCommandWordCount(catalog));
  return Array.from({ length: lengths }, (_, index) => index + 1).flatMap((taken) => {
    const path = words.slice(0, taken).map((word) => word.text);
    const command = catalog.findCommand(path.join(COMMAND_WORD_SEPARATOR));
    return command === undefined ? [] : [{ command, rest: words.slice(taken) }];
  });
}

/** The most words any command name or alias in the catalog has. */
function longestCommandWordCount(catalog: CliCatalog): number {
  return catalog.names.reduce(
    (longest, name) => Math.max(longest, name.split(COMMAND_WORD_SEPARATOR).length),
    0,
  );
}

/** The secret flags of every candidate, by name; `whole` where two disagree. */
function secretFlagsOf(candidates: readonly CandidateCommand[]): ReadonlyMap<string, SecretPart> {
  return mergeParts(candidates.flatMap(({ command }) => [...findSecretFlags(command.name)]));
}

/** The places of the positionals that fill a secret flag by their place, for any candidate. */
function filledPlaces(
  candidates: readonly CandidateCommand[],
  secrets: ReadonlyMap<string, SecretPart>,
): [number, SecretPart][] {
  return candidates.flatMap(({ command, rest }) =>
    positionalFlagNames(command, rest.length).flatMap((name, index) => {
      const part = secrets.get(name);
      const place = rest[index].place;
      return part === undefined || place === undefined
        ? []
        : [[place, part] as [number, SecretPart]];
    }),
  );
}

/** The places of the positionals a bare secret flag before them would take as its value. */
function bareFlagValuePlaces(
  positionals: readonly string[],
  secrets: ReadonlyMap<string, SecretPart>,
): [number, SecretPart][] {
  return positionals.flatMap((token, place) => {
    const part = isFlag(token) ? secrets.get(token.slice(FLAG_PREFIX.length)) : undefined;
    const next = positionals[place + 1];
    const isTaken = next !== undefined && !isFlag(next);
    return part !== undefined && isTaken ? [[place + 1, part] as [number, SecretPart]] : [];
  });
}

/** Entries merged by key; `whole` wins over a part, so a disagreement takes more. */
function mergeParts<Key>(entries: readonly (readonly [Key, SecretPart])[]): Map<Key, SecretPart> {
  const merged = new Map<Key, SecretPart>();
  for (const [key, part] of entries) {
    merged.set(key, merged.get(key) === "whole" ? "whole" : part);
  }
  return merged;
}

/** One positional: a value of a secret flag, a `--name=value` of one, or kept as it is. */
function rewritePositional(
  positional: { readonly token: string; readonly place: number; readonly plan: SecretPlan },
  replace: SecretReplacer,
): string {
  const { token, place, plan } = positional;
  const part = plan.values.get(place);
  return part === undefined
    ? rewriteFlagToken(token, plan.secrets, replace)
    : replaceSecretPart(token, part, replace);
}

/** A `--name=value` argument of a secret flag with its value's secret part replaced. */
function rewriteFlagToken(
  token: string,
  secrets: ReadonlyMap<string, SecretPart>,
  replace: SecretReplacer,
): string {
  const equals = token.indexOf(ASSIGNMENT);
  if (!isFlag(token) || equals === -1) {
    return token;
  }
  const part = secrets.get(token.slice(FLAG_PREFIX.length, equals));
  if (part === undefined) {
    return token;
  }
  return token.slice(0, equals + 1) + replaceSecretPart(token.slice(equals + 1), part, replace);
}

/** The flags, with every value of a secret one rewritten; names and order kept. */
function rewriteFlags<Flags extends CatalogCliArguments["flags"]>(
  flags: Flags,
  secrets: ReadonlyMap<string, SecretPart>,
  replace: SecretReplacer,
): Flags {
  // Built with `Object.fromEntries`, so a key such as `__proto__` stays an own field.
  const entries = Object.entries(flags).map(([name, value]) => {
    const part = secrets.get(name);
    return [name, part === undefined ? value : rewriteFlagValue(value, part, replace)];
  });
  return Object.fromEntries(entries) as Flags;
}

/** One flag's value: a switch stays; a value, or each item of a list, loses its secret part. */
function rewriteFlagValue(
  value: CatalogFlagValue,
  part: SecretPart,
  replace: SecretReplacer,
): CatalogFlagValue {
  if (value === true) {
    return value;
  }
  return typeof value === "string"
    ? replaceSecretPart(value, part, replace)
    : value.map((item) => replaceSecretPart(item, part, replace));
}

/**
 * One value with its secret part replaced: all of it, or what follows its first `=` (all of it
 * when it has none, as Orca's own `redactLoginAnswers` reads an answer).
 */
function replaceSecretPart(value: string, part: SecretPart, replace: SecretReplacer): string {
  const kept = part === "whole" ? 0 : value.indexOf(ASSIGNMENT) + 1;
  return value.slice(0, kept) + replace(value.slice(kept));
}
