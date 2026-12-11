import type { TargetKind } from "../../fleet/target.js";
import {
  BACKEND_OWNED_FLAG_NAMES,
  BACKEND_REFUSED_COMMANDS,
  TARGET_SELECTION_FLAG_NAMES,
} from "../backend-handling.js";
import type { CliCommandEntry, CliFlag } from "../catalog-entry.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import { findLocalPathFlags } from "../local-path-flags.js";
import { type ArgumentError, flagError, positionalError } from "./argument-error.js";
import { resolveDispatchedCommand } from "./positional-resolution.js";

/**
 * Checks a CLI call's arguments against the pinned catalog before the call reaches the policy gate
 * and the backend. It only refuses more than they do and replaces neither: they still check every
 * call. Errors name the flag or the positional's index and never repeat a value.
 */

/** A flag value: `true` for a bare switch, a string for a valued flag, a list for a repeated one. */
export type CatalogFlagValue = true | string | readonly string[];

/** A CLI call's arguments, as a client sends them. */
export interface CatalogCliArguments {
  /** Positionals after the command path. */
  readonly positionals: readonly string[];
  /** Flags by name, without `--`. */
  readonly flags: Readonly<Record<string, CatalogFlagValue>>;
}

/** The outcome: accepted, or refused with every reason found. */
export type ArgumentValidation =
  | { readonly ok: true; readonly command: string }
  | { readonly ok: false; readonly errors: readonly ArgumentError[] };

/** Orca's flag prefix; a positional that starts with it would be read as a flag. */
const FLAG_PREFIX = "--";
/** The argument mode of a command whose arguments go to another program unparsed. */
const PASSTHROUGH = "passthrough";
/** Why a call whose words Orca would hand to another command is refused. */
const DISPATCHES_ELSEWHERE = "Orca would run another command for these positionals.";

/** The errors for a flag the catalog's command does not accept, or undefined when it does. */
function refuseUnacceptedFlag(name: string, spec: CliFlag | undefined): ArgumentError | undefined {
  if (TARGET_SELECTION_FLAG_NAMES.includes(name)) {
    return flagError(
      "target_selection_flag",
      name,
      "selects a target, which only the backend does",
    );
  }
  if (BACKEND_OWNED_FLAG_NAMES.includes(name)) {
    return flagError("backend_owned_flag", name, "is set by the backend");
  }
  return spec ? undefined : flagError("unknown_flag", name, "is not a flag of this command");
}

/** The error for a value that does not fit the flag's spec, or undefined when it fits. */
function refuseValue(
  name: string,
  spec: CliFlag,
  value: CatalogFlagValue,
): ArgumentError | undefined {
  if (!spec.takesValue) {
    return value === true ? undefined : flagError("switch_given_value", name, "takes no value");
  }
  if (value === true) {
    return flagError("missing_value", name, "needs a value");
  }
  if (typeof value !== "string" && !spec.repeatable) {
    return flagError("repeated_flag", name, "may be given once");
  }
  return undefined;
}

/** What a check reads besides the arguments: the catalog, the command and the target kind. */
interface ValidationScope {
  readonly catalog: CliCatalog;
  readonly command: CliCommandEntry;
  /** The command words as the call names them: the canonical path or an alias. */
  readonly calledWords: readonly string[];
  readonly isLocalTarget: boolean;
  /** The command's flags that open a path on the machine running this server. */
  readonly localPathFlags: readonly string[];
}

/** The error for a local-path flag on a target other than this machine, if any. */
function refuseLocalPath(scope: ValidationScope, flag: string): ArgumentError | undefined {
  if (scope.isLocalTarget || !scope.localPathFlags.includes(flag)) {
    return undefined;
  }
  return flagError("local_path_flag", flag, "opens a file on this server, not on the target");
}

/** Every error about the flags. */
function checkFlags(scope: ValidationScope, args: CatalogCliArguments): ArgumentError[] {
  return Object.entries(args.flags).flatMap(([name, value]) => {
    const spec = scope.command.flags.find((flag) => flag.name === name);
    const error =
      refuseUnacceptedFlag(name, spec) ??
      (spec && refuseValue(name, spec, value)) ??
      refuseLocalPath(scope, name);
    return error ? [error] : [];
  });
}

/** Errors about single positionals: empty, or spelled like a flag. */
function checkPositionalTokens(positionals: readonly string[]): ArgumentError[] {
  return positionals.flatMap((value, index) => {
    if (value === "") {
      return [positionalError("empty_positional", index, "is empty")];
    }
    return value.startsWith(FLAG_PREFIX)
      ? [positionalError("positional_looks_like_flag", index, "starts with --")]
      : [];
  });
}

/**
 * The flag each positional fills, as Orca maps them: in order, and every extra positional of a
 * variadic command to its last positional name.
 */
function positionalFlagNames(command: CliCommandEntry, count: number): string[] {
  const names = command.positionals;
  const last = names.length - 1;
  return Array.from({ length: count }, (_, index) => names[Math.min(index, last)]).filter(isName);
}

/** True for a positional name; false for the gap past a command that takes none. */
function isName(name: string | undefined): name is string {
  return name !== undefined;
}

/** Errors about the flags the positionals fill: given twice, or a local path. */
function checkPositionalFlags(scope: ValidationScope, args: CatalogCliArguments): ArgumentError[] {
  return positionalFlagNames(scope.command, args.positionals.length).flatMap((name, index) => {
    if (Object.hasOwn(args.flags, name)) {
      return [positionalError("positional_flag_conflict", index, `fills --${name}, also given`)];
    }
    return refuseLocalPath(scope, name)
      ? [positionalError("local_path_flag", index, `fills --${name}, which opens a file here`)]
      : [];
  });
}

/** Errors about how the positionals map onto the command: count, the flags they fill, dispatch. */
function checkPositionalMapping(
  scope: ValidationScope,
  args: CatalogCliArguments,
): ArgumentError[] {
  const { catalog, command } = scope;
  const taken = command.positionals.length;
  if (args.positionals.length > taken && !command.variadicPositional) {
    return [positionalError("too_many_positionals", taken, "is more than the command takes")];
  }
  const errors = checkPositionalFlags(scope, args);
  // Orca resolves the words the backend renders, which are the ones the call named.
  const words = [...scope.calledWords, ...args.positionals];
  if (resolveDispatchedCommand(catalog.commands, words) !== command.name) {
    errors.push({ code: "dispatches_elsewhere", message: DISPATCHES_ELSEWHERE });
  }
  return errors;
}

/** The refusal for a name the catalog has no command for. The name is not repeated. */
const UNKNOWN_COMMAND: ArgumentError = {
  code: "unknown_command",
  message: "The pinned catalog has no such command.",
};
/** The refusal for a command the backend always refuses. */
const ALWAYS_REFUSED: ArgumentError = {
  code: "always_refused",
  message: "Orca runs this command outside its argument parser; the backend refuses it.",
};
/** The refusal for a command whose arguments go to another program unparsed. */
const NOT_VALIDATABLE: ArgumentError = {
  code: "not_validatable",
  message: "This command passes its arguments to another program unchecked.",
};

/** The command a name resolves to, or the refusal of the whole call before its arguments. */
function resolveCommand(catalog: CliCatalog, name: string): CliCommandEntry | ArgumentError {
  const command = catalog.findCommand(name);
  if (BACKEND_REFUSED_COMMANDS.includes(command?.name ?? name)) {
    return ALWAYS_REFUSED;
  }
  if (!command) {
    return UNKNOWN_COMMAND;
  }
  return command.argumentMode === PASSTHROUGH ? NOT_VALIDATABLE : command;
}

/**
 * Validates one CLI call's arguments against the pinned catalog.
 *
 * @param name - The command path or alias the call names; it is resolved through the catalog.
 * @param args - The call's positionals and flags.
 * @param options - The kind of target the call goes to, and the catalog to read.
 * @returns `ok` with the canonical command, or every error found.
 */
export function validateCliArguments(
  name: string,
  args: CatalogCliArguments,
  options: { readonly targetKind: TargetKind; readonly catalog?: CliCatalog },
): ArgumentValidation {
  const catalog = options.catalog ?? getCliCatalog();
  const command = resolveCommand(catalog, name);
  if ("code" in command) {
    return { ok: false, errors: [command] };
  }
  const scope: ValidationScope = {
    catalog,
    command,
    calledWords: name.split(" "),
    isLocalTarget: options.targetKind === "local",
    localPathFlags: findLocalPathFlags(command.name).map((row) => row.flag),
  };
  const errors = [
    ...checkFlags(scope, args),
    ...checkPositionalTokens(args.positionals),
    ...checkPositionalMapping(scope, args),
  ];
  return errors.length === 0 ? { ok: true, command: command.name } : { ok: false, errors };
}
