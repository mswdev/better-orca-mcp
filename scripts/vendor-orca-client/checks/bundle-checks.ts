/**
 * Checks run on every freshly built client bundle. Each returns the problems it found; the
 * vendoring run fails when any check finds one, so a new pin cannot quietly widen what runs
 * inside the server.
 */
import { builtinModules } from "node:module";
import { homedir, hostname, userInfo } from "node:os";
import type { Metafile } from "esbuild";
import {
  ALLOWED_PACKAGES,
  FRAMES_SUBSTITUTE,
  substituteImportCount,
  WS_SUBSTITUTE,
} from "../client-bundle.js";
import { oneLinkSites } from "./one-link.js";
import { parseSites } from "./parse-sites.js";
import { socketSites } from "./socket-sites.js";

/** Largest bundle accepted, in bytes. The pinned build is about 220 KB. */
export const BUNDLE_BUDGET_BYTES = 400_000;

/**
 * The only inputs allowed from Orca's main-process tree: the local socket transport's path and
 * file-mode helpers, which use only `node:fs` and `node:path` (no Electron, no main-process
 * state).
 */
export const ALLOWED_MAIN_INPUTS: ReadonlySet<string> = new Set([
  "src/main/daemon/endpoint/publication/daemon-private-file-modes.ts",
  "src/main/daemon/endpoint/publication/daemon-socket-endpoint-path.ts",
]);

/**
 * Environment variables the bundled code may read, each for a reason. None chooses a target,
 * a pairing, a profile, an execution host or a caller.
 *
 * - `ORCA_DISABLE_MOBILE_COMPRESSED_FRAMES`: turns off the compressed-frames capability
 *   (`src/shared/remote-runtime/remote-runtime-client-capabilities.ts`).
 * - `CODEX_SANDBOX`: only words the local transport's permission-denied message
 *   (`src/cli/runtime/connection/transport.ts`).
 */
export const ALLOWED_ENVIRONMENT_READS: ReadonlySet<string> = new Set([
  "ORCA_DISABLE_MOBILE_COMPRESSED_FRAMES",
  "CODEX_SANDBOX",
]);

/** The modules of this server's that the bundle imports in place of Orca's or `ws`'s. */
const SUBSTITUTE_SPECIFIERS: ReadonlySet<string> = new Set([
  WS_SUBSTITUTE.specifier,
  FRAMES_SUBSTITUTE.specifier,
]);

/** An import, require or dynamic import of `ws` itself (or a file inside it) in the output text. */
const BARE_WS_IMPORT = /(?:from\s*|require\(\s*|import\(\s*)["']ws(?:\/[^"']*)?["']/g;

/** Shorter host names are not looked for: they would match ordinary words in the code. */
const MIN_HOST_NAME_LENGTH = 6;

/** Absolute paths that are Orca constants, not anyone's machine: the daemon socket prefix. */
export const ALLOWED_ABSOLUTE_PATHS: ReadonlySet<string> = new Set(["/tmp/.orca-daemon-"]);

/** A quoted string that starts like an absolute POSIX or Windows path. */
const QUOTED_ABSOLUTE_PATH = /["'`]((?:\/[A-Za-z.][^"'`\s]*)|(?:[A-Za-z]:\\[^"'`\s]*))["'`]/g;
/** A home directory written the way shells and Windows write it. */
const HOME_PATH = /(?:~\/|\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+/g;
/** Every way bundled code can reach `process.env`. */
const ENVIRONMENT_ACCESS = /process\??\.env\b(?:\??\.([A-Za-z_][A-Za-z0-9_]*))?/g;
/** An `electron` import or require in the output text. */
const ELECTRON_IMPORT =
  /(?:from\s*|require\(\s*|import\(\s*)["'](?:electron|@electron\/[^"']*)["']/;

/** What the checks read: the bundle text and esbuild's metafile. */
export interface BuiltBundle {
  readonly code: string;
  readonly metafile: Metafile;
}

/** Where the build ran, so its own paths can be looked for in the output. */
export interface BuildLocation {
  readonly checkout: string;
  readonly repositoryRoot: string;
}

/**
 * Runs every bundle check.
 *
 * @param bundle - The built bundle.
 * @param location - The checkout and repository paths used for the build.
 * @returns One message per problem; empty when the bundle passes.
 */
export function checkBundle(bundle: BuiltBundle, location: BuildLocation): string[] {
  return [
    ...mainProcessInputs(bundle.metafile),
    ...electronImports(bundle),
    ...unexpectedExternals(bundle.metafile),
    ...unsubstitutedWs(bundle.code),
    ...socketSites(bundle.code),
    ...parseSites(bundle.code),
    ...oneLinkSites(bundle.code),
    ...localPaths(bundle.code, location),
    ...environmentReads(bundle.code),
    ...oversize(bundle.code),
  ];
}

/** Inputs under `src/main` other than {@link ALLOWED_MAIN_INPUTS}. */
export function mainProcessInputs(metafile: Metafile): string[] {
  return Object.keys(metafile.inputs)
    .filter((input) => input.startsWith("src/main/") && !ALLOWED_MAIN_INPUTS.has(input))
    .map((input) => `input from Orca's main process: ${input}`);
}

/** Any `electron` input, import or require. */
export function electronImports(bundle: BuiltBundle): string[] {
  const inputs = Object.values(bundle.metafile.inputs).flatMap((input) => input.imports);
  const problems = inputs
    .filter((imported) => isElectron(imported.path))
    .map((imported) => `electron import: ${imported.path}`);
  if (ELECTRON_IMPORT.test(bundle.code)) {
    problems.push("electron import in the output");
  }
  return problems;
}

/**
 * External imports that are neither Node modules, {@link ALLOWED_PACKAGES} nor the modules of
 * this server's that the two substitutions import ({@link WS_SUBSTITUTE},
 * {@link FRAMES_SUBSTITUTE}).
 */
export function unexpectedExternals(metafile: Metafile): string[] {
  const externals = Object.values(metafile.outputs)
    .flatMap((output) => output.imports)
    .filter((imported) => imported.external)
    .map((imported) => imported.path);
  return [...new Set(externals)]
    .filter((path) => !isNodeModule(path) && !ALLOWED_PACKAGES.has(packageName(path)))
    .filter((path) => !SUBSTITUTE_SPECIFIERS.has(path))
    .map((path) => `unexpected external: ${path}`);
}

/**
 * Any import of `ws` itself left in the output, and an output that imports the substitute
 * nowhere: either would let a socket handle more than one frame per loop turn. A socket built
 * any other way (a global, a network module, a load of a computed name) is the socket census's
 * to find ({@link socketSites}).
 */
export function unsubstitutedWs(code: string): string[] {
  const problems = [...code.matchAll(BARE_WS_IMPORT)].map(
    (match) => `ws imported without the substitute: ${match[0]}`,
  );
  if (substituteImportCount(code) === 0) {
    problems.push(`no import of the ws substitute ${WS_SUBSTITUTE.specifier}`);
  }
  return problems;
}

/**
 * Absolute or home paths in the output, and this machine's own paths, user name and host name
 * anywhere in it.
 */
export function localPaths(code: string, location: BuildLocation): string[] {
  const quoted = [...code.matchAll(QUOTED_ABSOLUTE_PATH)]
    .map((match) => match[1] ?? "")
    .filter((path) => !ALLOWED_ABSOLUTE_PATHS.has(path));
  const homes = [...code.matchAll(HOME_PATH)].map((match) => match[0]);
  const machine = machineStrings(location).filter((value) => code.includes(value));
  return [...new Set([...quoted, ...homes, ...machine])].map(
    (path) => `local or absolute path in the output: ${path}`,
  );
}

/** `process.env` reads outside {@link ALLOWED_ENVIRONMENT_READS}, including whole-object use. */
export function environmentReads(code: string): string[] {
  return [...code.matchAll(ENVIRONMENT_ACCESS)]
    .map((match) => match[1])
    .filter((name) => name === undefined || !ALLOWED_ENVIRONMENT_READS.has(name))
    .map((name) => `environment read outside the allow-list: ${name ?? "process.env"}`);
}

/** The bundle's size, when over {@link BUNDLE_BUDGET_BYTES}. */
export function oversize(code: string): string[] {
  const bytes = Buffer.byteLength(code, "utf8");
  return bytes > BUNDLE_BUDGET_BYTES
    ? [`bundle is ${bytes} bytes, over the ${BUNDLE_BUDGET_BYTES}-byte budget`]
    : [];
}

/** Paths and names of the machine that ran the build, which must never reach the output. */
function machineStrings(location: BuildLocation): string[] {
  const host = hostname();
  const paths = [location.checkout, location.repositoryRoot, homedir(), `/${userInfo().username}/`];
  return host.length >= MIN_HOST_NAME_LENGTH ? [...paths, host] : paths;
}

/** True for `electron` and `@electron/*`. */
function isElectron(path: string): boolean {
  return path === "electron" || path.startsWith("electron/") || path.startsWith("@electron/");
}

/** True for a Node built-in module, with or without the `node:` prefix. */
function isNodeModule(path: string): boolean {
  return path.startsWith("node:") || builtinModules.includes(path);
}

/** The package an import path names: `zod` for `zod/v4`, `@scope/name` for scoped packages. */
function packageName(path: string): string {
  const parts = path.split("/");
  return path.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? path);
}
