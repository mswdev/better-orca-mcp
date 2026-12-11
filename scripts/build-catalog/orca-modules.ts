/**
 * Loads Orca's own command registry from a checkout, outside Electron: esbuild bundles the spec
 * list and the helpers Orca's parser and dispatcher use, and the bundle is imported from memory.
 * Nothing is written, inside the checkout or anywhere else.
 */
import { realpathSync } from "node:fs";
import { relative, resolve } from "node:path";
import { build, type Plugin } from "esbuild";

/** One command spec as Orca registers it (`CommandSpec` in `src/cli/discovery/command-spec.ts`). */
export interface OrcaCommandSpec {
  readonly path: readonly string[];
  readonly aliases?: readonly (readonly string[])[];
  readonly argumentMode?: "parsed" | "passthrough";
  readonly destructive?: boolean;
  readonly hidden?: boolean;
  readonly summary: string;
  readonly usage: string;
  readonly allowedFlags: readonly string[];
  readonly repeatableFlags?: readonly string[];
  readonly booleanFlags?: readonly string[];
  readonly valueFlags?: readonly string[];
  readonly positionalArgs?: readonly string[];
  readonly variadicPositional?: boolean;
  readonly examples?: readonly string[];
  readonly notes?: readonly string[];
  readonly browserPageTarget?: boolean;
  readonly identityFlagRoles?: Readonly<Record<string, string>>;
}

/** One lazily loaded group of CLI handlers (`src/cli/dispatch/handler-group-manifest.ts`). */
export interface OrcaHandlerGroup {
  readonly name: string;
  readonly keys: readonly string[];
  /** The handler module, relative to the Orca repository, as its `.ts` source file. */
  readonly module: string;
}

/** Everything the catalog reads from Orca's code. */
export interface OrcaModules {
  readonly commandSpecs: readonly OrcaCommandSpec[];
  /** Orca's `ignoresRemoteSelection` (`src/cli/dispatch/remote-selection-scope.ts`). */
  readonly ignoresRemoteSelection: (path: readonly string[]) => boolean;
  /** Orca's `effectiveAllowedFlags` (`src/cli/arguments/args.ts`). */
  readonly effectiveAllowedFlags: (spec: OrcaCommandSpec) => readonly string[];
  /** `CLI_GLOBAL_FLAGS`, `CLI_GLOBAL_VALUE_FLAGS` and `CLI_BOOLEAN_FLAGS`. */
  readonly globalFlags: readonly string[];
  readonly globalValueFlags: readonly string[];
  readonly booleanFlags: ReadonlySet<string>;
  readonly handlerGroups: readonly OrcaHandlerGroup[];
}

/** The bundle's entry: Orca's real exports, by their paths in the Orca repository. */
const ENTRY_SOURCE = [
  'export { COMMAND_SPECS } from "./src/cli/specs/index.ts";',
  'export { ignoresRemoteSelection } from "./src/cli/dispatch/remote-selection-scope.ts";',
  'export { effectiveAllowedFlags } from "./src/cli/arguments/args.ts";',
  'export { CLI_GLOBAL_FLAGS, CLI_GLOBAL_VALUE_FLAGS, CLI_BOOLEAN_FLAGS } from "./src/shared/cli/cli-argument-boundary.ts";',
  'export { HANDLER_GROUPS } from "./src/cli/dispatch/handler-group-manifest.ts";',
].join("\n");

/** A handler group's lazy `import("…")`, as esbuild prints it. */
const DYNAMIC_IMPORT_PATH = /import\(\s*["']([^"']+)["']\s*\)/;
const EMITTED_EXTENSION = /\.js$/;

/**
 * Keeps handler modules out of the bundle: a handler group loads its module with a dynamic
 * `import()`, which the catalog never runs. The path is kept relative to the Orca repository so
 * the group can be traced to its module's source.
 */
function lazyHandlerModules(sourceDirectory: string): Plugin {
  return {
    name: "lazy-handler-modules",
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /.*/ }, (args) =>
        args.kind === "dynamic-import"
          ? { path: relative(sourceDirectory, resolve(args.resolveDir, args.path)), external: true }
          : undefined,
      );
    },
  };
}

/**
 * Bundles and imports Orca's registry.
 *
 * @param sourceDirectory - A checkout of Orca at the pinned commit.
 * @param nodeModulesDirectory - Where Orca's own package imports (only `zod`) resolve from: Orca's
 *   checkout has no installed packages. Any other unresolved import fails the build.
 * @returns The loaded registry.
 * @throws Error when bundling fails or an export is missing or has the wrong shape.
 */
export async function loadOrcaModules(
  sourceDirectory: string,
  nodeModulesDirectory: string,
): Promise<OrcaModules> {
  // esbuild reports resolved, real paths; a checkout reached through a symbolic link (macOS's
  // temporary directory is one) would otherwise give handler paths outside the checkout.
  const checkout = realpathSync(sourceDirectory);
  const result = await build({
    stdin: { contents: ENTRY_SOURCE, resolveDir: checkout, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    nodePaths: [nodeModulesDirectory],
    plugins: [lazyHandlerModules(checkout)],
  });
  const code = result.outputFiles[0].text;
  const exports: Record<string, unknown> = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
  );
  return readExports(exports);
}

/** Checks the bundle's exports and gives them their types. */
function readExports(exports: Record<string, unknown>): OrcaModules {
  const booleanFlags = exports.CLI_BOOLEAN_FLAGS;
  if (!(booleanFlags instanceof Set)) {
    throw new Error("Orca's CLI_BOOLEAN_FLAGS is not a set.");
  }
  return {
    commandSpecs: requireArray<OrcaCommandSpec>(exports.COMMAND_SPECS, "COMMAND_SPECS"),
    ignoresRemoteSelection: requireFunction(
      exports.ignoresRemoteSelection,
      "ignoresRemoteSelection",
    ),
    effectiveAllowedFlags: requireFunction(exports.effectiveAllowedFlags, "effectiveAllowedFlags"),
    globalFlags: requireArray<string>(exports.CLI_GLOBAL_FLAGS, "CLI_GLOBAL_FLAGS"),
    globalValueFlags: requireArray<string>(
      exports.CLI_GLOBAL_VALUE_FLAGS,
      "CLI_GLOBAL_VALUE_FLAGS",
    ),
    booleanFlags: new Set([...booleanFlags].map(String)),
    handlerGroups: requireArray<RawHandlerGroup>(exports.HANDLER_GROUPS, "HANDLER_GROUPS").map(
      toHandlerGroup,
    ),
  };
}

/** A handler group as Orca defines it. */
interface RawHandlerGroup {
  readonly name: string;
  readonly keys: readonly string[];
  readonly load: () => unknown;
}

/** Traces a handler group to its module through the path in its lazy import. */
function toHandlerGroup(group: RawHandlerGroup): OrcaHandlerGroup {
  const match = DYNAMIC_IMPORT_PATH.exec(String(group.load));
  if (match === null) {
    throw new Error(`Orca's handler group ${group.name} has no lazy module import.`);
  }
  return {
    name: group.name,
    keys: group.keys,
    module: match[1].replace(EMITTED_EXTENSION, ".ts"),
  };
}

/** Asserts an export is an array. */
function requireArray<T>(value: unknown, name: string): readonly T[] {
  if (!Array.isArray(value)) {
    throw new Error(`Orca's ${name} is not an array.`);
  }
  return value;
}

/** Asserts an export is a function. */
function requireFunction<T>(value: unknown, name: string): T {
  if (typeof value !== "function") {
    throw new Error(`Orca's ${name} is not a function.`);
  }
  return value as T;
}
