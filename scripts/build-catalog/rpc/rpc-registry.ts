/**
 * Loads Orca's runtime method registry (`ALL_RPC_METHODS`) from a checkout, outside Electron, the
 * way Orca's own generator does (`config/scripts/plugin-authoring/rpc-catalog/
 * generate-rpc-params-catalog.mjs`): esbuild bundles the registry as CommonJS with the generator's
 * defines, and the bundle is evaluated from memory. Nothing is written, inside the checkout or
 * anywhere else, and no handler is ever called.
 */
import { realpathSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { join } from "node:path";
import { compileFunction } from "node:vm";
import { build, type Plugin } from "esbuild";
import type { ToJSONSchemaParams } from "zod/v4/core";

/** The registry module, relative to the Orca repository. */
export const REGISTRY_MODULE = "src/main/runtime/rpc/methods/rpc-method-registry.ts";

/**
 * The defines Orca's generator builds with, so that every method a build can register is
 * registered, every dark switch's included.
 */
const REGISTRY_DEFINES = { ORCA_SIDEBAR_INPUTS: '"main"', ORCA_LAYOUT_OWNER: '"main"' };
/** The layout-owner setting the switch module reads when the bundle loads, as in Orca's generator. */
const LAYOUT_OWNER_VARIABLE = "ORCA_LAYOUT_OWNER_RESOLVED";
const LAYOUT_OWNER_VALUE = "main";

/**
 * The bundle's entry: Orca's registry, and the JSON Schema converter of the very copy of `zod` the
 * registry's schemas were built with (Orca's lazy schemas mirror their metadata into that copy's
 * registry, so a second copy would not see it).
 */
const ENTRY_SOURCE = [
  `export { ALL_RPC_METHODS } from "./${REGISTRY_MODULE}";`,
  'export { toJSONSchema } from "zod";',
].join("\n");

/**
 * What a package import becomes. Handlers never run, so a package is never needed while the
 * registry loads; any call or construction of one throws, so a package used at load time fails the
 * build instead of quietly giving a wrong registry.
 */
const PACKAGE_STUB = `
const fail = () => { throw new Error("A package Orca's registry imports was used while it loaded."); };
const stub = new Proxy(function stub() {}, {
  get: (target, key) => (key === "__esModule" ? false : key === Symbol.toPrimitive ? () => "" : stub),
  apply: fail,
  construct: fail,
});
module.exports = stub;
`;
const STUB_NAMESPACE = "orca-package-stub";

/** A Zod schema as the converter sees it: only its definition's type is read directly. */
export interface ZodSchemaLike {
  readonly _zod: { readonly def: { readonly type: string } };
}

/** Converts one Zod schema to JSON Schema, with the converter of the registry's own `zod`. */
export type JsonSchemaConverter = (
  schema: ZodSchemaLike,
  params: ToJSONSchemaParams,
) => Record<string, unknown>;

/** An orchestration method's access declaration, as Orca defines it. */
export interface OrcaOrchestrationAccess {
  readonly kind: string;
  readonly caller?: string;
  readonly callerPane?: string;
  readonly server?: string;
  readonly targets: Readonly<Record<string, string>>;
  readonly collection?: boolean;
  readonly rule?: unknown;
}

/** One method as Orca registers it (`RpcAnyMethodDeclaration` in `src/main/runtime/rpc/core.ts`). */
export interface OrcaRpcMethod {
  readonly name: string;
  readonly permission: string;
  /** `not-shared`, or a share access whose `kind` names its check. */
  readonly share: string | { readonly kind: string };
  /** A Zod schema, or null for a method that takes no parameters. */
  readonly params: ZodSchemaLike | null;
  readonly stream?: boolean;
  readonly answersLayoutWrite?: boolean;
  readonly orchestrationAccess?: OrcaOrchestrationAccess;
}

/** The loaded registry. */
export interface OrcaRpcRegistry {
  readonly methods: readonly OrcaRpcMethod[];
  readonly toJsonSchema: JsonSchemaConverter;
  /** Every package the registry imports that was replaced by a stub, sorted. */
  readonly stubbedPackages: readonly string[];
}

/** True for a Node built-in, with or without its `node:` prefix or a subpath. */
function isNodeBuiltin(specifier: string): boolean {
  const name = specifier.replace(/^node:/, "");
  return builtinModules.includes(name) || builtinModules.includes(name.split("/")[0] ?? "");
}

/** A package's name from an import specifier: `@scope/name` or `name`. */
function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return (specifier.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
}

/** Keeps Node built-ins external, bundles `zod`, and stubs every other package. */
function stubPackages(stubbed: Set<string>): Plugin {
  return {
    name: "stub-packages",
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^[^./]/ }, (args) => {
        if (isNodeBuiltin(args.path)) {
          return { path: args.path, external: true };
        }
        if (packageName(args.path) === "zod") {
          return undefined;
        }
        stubbed.add(packageName(args.path));
        return { path: args.path, namespace: STUB_NAMESPACE };
      });
      pluginBuild.onLoad({ filter: /.*/, namespace: STUB_NAMESPACE }, () => ({
        contents: PACKAGE_STUB,
        loader: "js",
      }));
    },
  };
}

/** Evaluates a CommonJS bundle from memory, resolving its externals (Node built-ins) normally. */
function evaluateBundle(code: string, filename: string): Record<string, unknown> {
  const module = { exports: {} as Record<string, unknown> };
  const run = compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename,
  });
  run(module.exports, createRequire(filename), module, filename, filename);
  return module.exports;
}

/**
 * Bundles and loads Orca's runtime method registry.
 *
 * @param sourceDirectory - A checkout of Orca at the pinned commit.
 * @param nodeModulesDirectory - Where `zod` resolves from: Orca's checkout has no installed packages.
 * @returns The methods, the converter of their `zod`, and the packages that were stubbed.
 * @throws Error when bundling fails, a stubbed package is used while loading, or an export is
 *   missing or has the wrong shape.
 */
export async function loadRpcRegistry(
  sourceDirectory: string,
  nodeModulesDirectory: string,
): Promise<OrcaRpcRegistry> {
  // esbuild reports resolved, real paths; see loadOrcaModules.
  const checkout = realpathSync(sourceDirectory);
  const stubbed = new Set<string>();
  const result = await build({
    stdin: { contents: ENTRY_SOURCE, resolveDir: checkout, loader: "ts" },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    logLevel: "silent",
    nodePaths: [nodeModulesDirectory],
    define: REGISTRY_DEFINES,
    plugins: [stubPackages(stubbed)],
  });
  const exports = withLayoutOwner(() =>
    evaluateBundle(result.outputFiles[0].text, join(checkout, "rpc-registry.cjs")),
  );
  return readExports(exports, [...stubbed].sort());
}

/** Runs a function with the layout-owner setting in place, and puts the old value back after. */
function withLayoutOwner<T>(run: () => T): T {
  const previous = process.env[LAYOUT_OWNER_VARIABLE];
  process.env[LAYOUT_OWNER_VARIABLE] = LAYOUT_OWNER_VALUE;
  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete process.env[LAYOUT_OWNER_VARIABLE];
    } else {
      process.env[LAYOUT_OWNER_VARIABLE] = previous;
    }
  }
}

/** Checks the bundle's exports and gives them their types. */
function readExports(exports: Record<string, unknown>, stubbedPackages: string[]): OrcaRpcRegistry {
  const methods = exports.ALL_RPC_METHODS;
  if (!Array.isArray(methods)) {
    throw new Error("Orca's ALL_RPC_METHODS is not an array.");
  }
  if (typeof exports.toJSONSchema !== "function") {
    throw new Error("The registry's zod has no toJSONSchema.");
  }
  return {
    methods,
    toJsonSchema: exports.toJSONSchema as JsonSchemaConverter,
    stubbedPackages,
  };
}
