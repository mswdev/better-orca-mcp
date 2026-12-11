/**
 * Finds the commands Orca runs on the machine running its CLI whatever runtime is selected, where
 * that cannot be read from an exported function: the entry points that run before the argument
 * parser, and the handler modules that refuse a remote selection. Both read Orca's source text,
 * and both fail when the text they anchor on is gone, so a change at a new pin is looked at by a
 * person instead of silently dropping a local-only command.
 */
import type { OrcaHandlerGroup } from "./orca-modules.js";

/** The source of one pre-parser entry point. */
export interface PreParserSource {
  /** Path of the file, relative to the Orca repository. */
  readonly file: string;
  /** The file's text. */
  readonly text: string;
  /** Text that ends the pre-parser part of the file; matches after it are not pre-parser. */
  readonly parserCall?: string;
}

/** A command Orca's entry point runs before the parser. */
export interface PreParserCommand {
  readonly name: string;
  readonly source: string;
}

/** The two files whose `argv[0] === '…'` branches run before Orca's parser. */
export const PRE_PARSER_FILES = {
  /** `main` runs `mcp stdio-bridge` before even loading the parser. */
  index: "src/cli/index.ts",
  /** `runCliMain` runs a few commands before it calls `parseArgs`. */
  cliMain: "src/cli/cli-main.ts",
} as const;

/** The call that starts Orca's parser in `cli-main.ts`. */
export const PARSER_CALL = "parseArgs(";

/** `argv[0] === 'word'`, optionally followed by `&& argv[1] === 'word'`. */
const ARGV_BRANCH = /argv\[0\] === '([a-z][a-z0-9-]*)'(?: && argv\[1\] === '([a-z][a-z0-9-]*)')?/g;

/** One of Orca's helpers that refuse a remote selection or a remote client. */
export interface RefusalHelper {
  /** The function's name. */
  readonly name: string;
  /** The file that defines it, relative to the Orca repository. */
  readonly definedIn: string;
}

/**
 * Orca's helpers that refuse a remote selection or a remote client. A handler module that calls
 * one (defining it, or importing it by name) refuses, for some or all of its commands, to act
 * anywhere but on this machine.
 */
export const REMOTE_REFUSAL_HELPERS: readonly RefusalHelper[] = [
  {
    name: "rejectRemoteSelectionFlags",
    definedIn: "src/cli/dispatch/remote-selection-flag-rejection.ts",
  },
  // Calls rejectRemoteSelectionFlags for every plugin authoring command.
  { name: "resolveLocalPluginPath", definedIn: "src/cli/plugins/plugin-cli-output.ts" },
  { name: "rejectForwardedSkillFilesystem", definedIn: "src/cli/skills/skill-sharing.ts" },
  { name: "requirePairingOwner", definedIn: "src/cli/server/pair.ts" },
  // Calls rejectRemoteSelectionFlags for every `google` setup command.
  { name: "prepare", definedIn: "src/cli/google/google.ts" },
];

/**
 * Commands in a refusing handler module whose own handler acts on the selected runtime. Each was
 * read at the pin; the scan fails if one is no longer in a refusing module.
 */
export const REFUSAL_SCAN_EXCEPTIONS: readonly string[] = [
  // src/cli/hosts/environment.ts:33: reads and sets the selected runtime's machine name; only the
  // module's pairing-store listings refuse a remote selection.
  "host name",
];

/**
 * Lists the commands each file branches to before the parser runs.
 *
 * @param sources - Each file with its text.
 * @returns Each command once, in file order.
 * @throws Error when a file has no branch, or its parser call is missing.
 */
export function findPreParserCommands(sources: readonly PreParserSource[]): PreParserCommand[] {
  const commands = sources.flatMap((source) => {
    const commands = [...preParserText(source).matchAll(ARGV_BRANCH)].map((match) => ({
      name: match[2] === undefined ? match[1] : `${match[1]} ${match[2]}`,
      source: source.file,
    }));
    if (commands.length === 0) {
      throw new Error(`No pre-parser command found in ${source.file}; review the scan.`);
    }
    return commands;
  });
  // A file may branch to the same command twice (`index.ts` does, for its module and main paths).
  return commands.filter(
    (command, index) => commands.findIndex((other) => other.name === command.name) === index,
  );
}

/** The part of a file before its parser call, or the whole file when it has none. */
function preParserText(source: PreParserSource): string {
  if (source.parserCall === undefined) {
    return source.text;
  }
  const end = source.text.indexOf(source.parserCall);
  if (end < 0) {
    throw new Error(`${source.file} no longer calls ${source.parserCall}; review the scan.`);
  }
  return source.text.slice(0, end);
}

/**
 * Lists the command keys of every handler group whose module calls a refusal helper, less the
 * reviewed {@link REFUSAL_SCAN_EXCEPTIONS}. A group is one module, so a command whose own handler
 * does not refuse is marked too unless it is listed: the table must then class it `self`, the
 * stricter reading.
 *
 * @param groups - Orca's handler groups.
 * @param readModule - Reads a module's text by its path in the Orca repository.
 * @returns The command keys, sorted.
 * @throws Error when a helper is called by no handler module, or an exception is not marked.
 */
export function findRefusingCommands(
  groups: readonly OrcaHandlerGroup[],
  readModule: (path: string) => string,
): string[] {
  const modules = groups.map((group) => ({ group, text: readModule(group.module) }));
  const unused = REMOTE_REFUSAL_HELPERS.filter(
    (helper) => !modules.some((module) => callsHelper(module, helper)),
  );
  if (unused.length > 0) {
    throw new Error(`No handler module calls ${unused.map((helper) => helper.name).join(", ")}.`);
  }
  const marked = modules
    .filter((module) => REMOTE_REFUSAL_HELPERS.some((helper) => callsHelper(module, helper)))
    .flatMap((module) => module.group.keys);
  const stale = REFUSAL_SCAN_EXCEPTIONS.filter((command) => !marked.includes(command));
  if (stale.length > 0) {
    throw new Error(`Refusal scan exceptions no longer apply: ${stale.join(", ")}.`);
  }
  return marked.filter((command) => !REFUSAL_SCAN_EXCEPTIONS.includes(command)).sort();
}

/** A handler module and its text. */
interface HandlerModuleText {
  readonly group: OrcaHandlerGroup;
  readonly text: string;
}

/**
 * Whether a module calls a helper: a call that is not the definition, in the module that defines
 * it or in one that imports it by name.
 */
function callsHelper(module: HandlerModuleText, helper: RefusalHelper): boolean {
  const isCalled = new RegExp(`(?<!function )\\b${helper.name}\\(`).test(module.text);
  const isImported = new RegExp(`import\\s*{[^}]*\\b${helper.name}\\b[^}]*}\\s*from`).test(
    module.text,
  );
  return isCalled && (module.group.module === helper.definedIn || isImported);
}
