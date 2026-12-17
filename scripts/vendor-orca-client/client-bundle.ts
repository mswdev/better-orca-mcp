/**
 * Builds the vendored Orca client: one ESM file holding exactly the named exports listed in
 * `entries.json`, bundled from an Orca checkout at the pinned commit.
 */
import { dirname, join } from "node:path";
import {
  build,
  version as esbuildVersion,
  type Metafile,
  type OnResolveArgs,
  type OnResolveResult,
  type Plugin,
} from "esbuild";
import type { OrcaPin } from "../../src/config/orca-pin.js";
import type { EntryGroup } from "./entries.js";

/** The bundle's file name inside the vendored directory. */
export const BUNDLE_FILE_NAME = "orca-client.js";

/**
 * Packages left as imports even though nothing lists them: `ws` loads them only when they are
 * installed, as optional speed-ups, and the product does not install them.
 */
const OPTIONAL_WS_ADDONS = ["bufferutil", "utf-8-validate"];

/**
 * The first of the two changes the build makes to Orca's code, and the one package the bundle
 * imports from a module of this server's instead: every bare `ws` import becomes an import of
 * `specifier`, relative to the vendored directory, and stays external. The bundle's output
 * differs in those import lines, and `npm run vendor:check` compares it byte for byte. The module
 * there is `ws`'s WebSocket with `allowSynchronousEvents: false`, so Orca's client handles one
 * frame per loop turn on each socket it opens, and each socket carries the account of the call
 * that built it (`src/backend/native/socket/deferred-web-socket.ts`).
 */
export const WS_SUBSTITUTE = {
  package: "ws",
  specifier: "../socket/deferred-web-socket.js",
} as const;

/**
 * The second and last change the build makes to Orca's code: the request router's one import of
 * `./remote-runtime-request-frames` (its `parseRemoteRuntimeJsonText`) resolves to a module the
 * build writes, which hands Orca's own function to `wrapper`, from `specifier` (a module of this
 * server's, kept external), and exports what that returns under the same name. So the router
 * charges each frame to its call before Orca's function parses it
 * (`src/backend/native/socket/counted-request-frames.ts`). Every other importer of Orca's frames
 * module, the stream's frame router among them, keeps Orca's function as it is, and
 * `checks/parse-sites.ts` pins every parse in the bundle.
 */
export const FRAMES_SUBSTITUTE = {
  importer: "src/shared/remote-runtime/requests/remote-runtime-request-response-router.ts",
  module: "./remote-runtime-request-frames",
  parse: "parseRemoteRuntimeJsonText",
  specifier: "../socket/counted-request-frames.js",
  wrapper: "countedRequestFrameParse",
  namespace: "counted-request-frames",
} as const;

/** The text of the module {@link FRAMES_SUBSTITUTE} writes in place of the router's import. */
const COUNTED_FRAMES_SOURCE = [
  `import { ${FRAMES_SUBSTITUTE.parse} as parseWithOrca } from "${FRAMES_SUBSTITUTE.module}";`,
  `import { ${FRAMES_SUBSTITUTE.wrapper} } from "${FRAMES_SUBSTITUTE.specifier}";`,
  `export const ${FRAMES_SUBSTITUTE.parse} = ${FRAMES_SUBSTITUTE.wrapper}(parseWithOrca);`,
].join("\n");

/** The written module's path in its own namespace. */
const COUNTED_FRAMES_PATH = "router-frames";

/** A pattern matching exactly this text. */
function exactly(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

/**
 * The written module for the router's import of Orca's frames module; nothing for any other
 * importer, the written module's own import of Orca's module included.
 */
function resolveRouterFrames(args: OnResolveArgs): OnResolveResult | undefined {
  const isRouter = args.namespace === "file" && args.importer.endsWith(FRAMES_SUBSTITUTE.importer);
  return isRouter
    ? { path: COUNTED_FRAMES_PATH, namespace: FRAMES_SUBSTITUTE.namespace }
    : undefined;
}

/** Resolves the router's import of Orca's frames module to the written module. */
const substituteFrames: Plugin = {
  name: "substitute-request-frames",
  setup(pluginBuild) {
    const routerDirectory = dirname(
      join(pluginBuild.initialOptions.absWorkingDir ?? "", FRAMES_SUBSTITUTE.importer),
    );
    pluginBuild.onResolve({ filter: exactly(FRAMES_SUBSTITUTE.module) }, resolveRouterFrames);
    pluginBuild.onResolve({ filter: exactly(FRAMES_SUBSTITUTE.specifier) }, () => ({
      path: FRAMES_SUBSTITUTE.specifier,
      external: true,
    }));
    pluginBuild.onLoad({ filter: /.*/, namespace: FRAMES_SUBSTITUTE.namespace }, () => ({
      contents: COUNTED_FRAMES_SOURCE,
      loader: "js",
      resolveDir: routerDirectory,
    }));
  },
};

/**
 * Packages the bundle may import, besides Node's own modules: the externals the build leaves as
 * imports (`packages: "external"` below), whose versions `locked-versions.ts` checks against
 * Orca's lockfile and which the bundle checks allow.
 */
export const ALLOWED_PACKAGES: ReadonlySet<string> = new Set(["ws", "tweetnacl", "zod"]);

/**
 * How many imports of a substitute's module the output holds: for {@link WS_SUBSTITUTE}, the
 * default, one per Orca module that imports `ws`; for {@link FRAMES_SUBSTITUTE}, one.
 *
 * @param code - The bundle text.
 * @param specifier - The substitute's module, as the bundle imports it.
 * @returns The count.
 */
export function substituteImportCount(
  code: string,
  specifier: string = WS_SUBSTITUTE.specifier,
): number {
  return code.split(`from "${specifier}"`).length - 1;
}

/** Resolves the bundle's bare `ws` imports to {@link WS_SUBSTITUTE}'s module, kept external. */
const substituteWs: Plugin = {
  name: "substitute-ws",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^ws$/ }, () => ({
      path: WS_SUBSTITUTE.specifier,
      external: true,
    }));
  },
};

/**
 * Defines `require`, `__filename` and `__dirname` for code bundled into an ES module. Orca's
 * source is written for CommonJS output in places (for example
 * `src/shared/secure-storage/windows-security-addon.ts` reads `__dirname` at load), and esbuild's
 * `require` shim throws in ESM unless a real `require` is in scope.
 */
const MODULE_SCOPE_SHIM = [
  "import { createRequire as __orcaCreateRequire } from 'node:module';",
  "import { fileURLToPath as __orcaFileURLToPath } from 'node:url';",
  "import { dirname as __orcaDirname } from 'node:path';",
  "const require = __orcaCreateRequire(import.meta.url);",
  "const __filename = __orcaFileURLToPath(import.meta.url);",
  "const __dirname = __orcaDirname(__filename);",
].join("\n");

/** The built bundle and what esbuild recorded about its inputs and imports. */
export interface ClientBundle {
  readonly code: string;
  readonly metafile: Metafile;
  readonly esbuildVersion: string;
}

/**
 * The generated entry module: one named re-export line per defining module. Named re-exports,
 * not `export *`, so a name Orca removes or renames fails the build instead of vanishing.
 *
 * @param groups - The bundled entries.
 * @returns The entry's source text.
 */
export function entrySource(groups: readonly EntryGroup[]): string {
  const lines = groups.map(
    (group) => `export { ${Object.keys(group.exports).join(", ")} } from "./${group.module}";`,
  );
  return `${lines.join("\n")}\n`;
}

/**
 * Bundles the client from a checkout. The entry is passed on stdin with the checkout as the
 * working directory, so every path esbuild records is relative to the checkout.
 *
 * @param checkout - The verified Orca checkout.
 * @param groups - The bundled entries.
 * @param pin - The pinned release, named in the banner.
 * @returns The bundle text and metafile.
 * @throws Error when esbuild reports an error (a missing file or export, for example).
 */
export async function buildClientBundle(
  checkout: string,
  groups: readonly EntryGroup[],
  pin: OrcaPin,
): Promise<ClientBundle> {
  const result = await build({
    stdin: { contents: entrySource(groups), resolveDir: checkout, loader: "ts" },
    absWorkingDir: checkout,
    bundle: true,
    write: false,
    outfile: BUNDLE_FILE_NAME,
    platform: "node",
    format: "esm",
    target: "node24",
    packages: "external",
    external: OPTIONAL_WS_ADDONS,
    plugins: [substituteWs, substituteFrames],
    banner: { js: `${generatedHeader(pin)}\n${MODULE_SCOPE_SHIM}` },
    legalComments: "eof",
    metafile: true,
    logLevel: "silent",
  });
  const [output] = result.outputFiles;
  if (output === undefined) {
    throw new Error("esbuild produced no output");
  }
  return { code: output.text, metafile: result.metafile, esbuildVersion };
}

/** The first line of the bundle: where it came from and how to regenerate it. */
function generatedHeader(pin: OrcaPin): string {
  return `// GENERATED from stablyai/orca ${pin.tag} (${pin.commit}) by scripts/vendor-orca-client. Do not edit; run \`npm run vendor\`.`;
}
