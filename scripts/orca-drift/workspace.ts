/**
 * The bump's temporary folder. Everything the bump writes goes into it first: a copy of the parts of
 * the repository the scripts need, the downloaded tarballs, the scripts' own temporary directory,
 * the catalog preview and, for a dry run, the Orca checkout. Only a real run then copies the new
 * pin and the files the unmodified scripts regenerated back into the repository.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";

/** The pin file, relative to the repository. */
export const PIN_FILE = "orca-pin.json";
/** The generated catalogs, relative to the repository. */
export const CATALOG_FILES = {
  cli: join("src", "catalog", "generated", "orca-cli-catalog.json"),
  rpc: join("src", "catalog", "generated", "orca-rpc-catalog.json"),
} as const;
/** The catalog previews' file names, the same as the committed catalogs'. */
export const PREVIEW_FILES = {
  cli: basename(CATALOG_FILES.cli),
  rpc: basename(CATALOG_FILES.rpc),
} as const;
/** The vendored client's directory, relative to the repository. */
export const VENDORED_DIRECTORY = join("src", "backend", "native", "vendored");
/** The vendored bundle, relative to the repository. */
export const BUNDLE_FILE = join(VENDORED_DIRECTORY, "orca-client.js");
/** The vendoring script's entry list, relative to the repository. */
export const ENTRIES_FILE = join("scripts", "vendor-orca-client", "entries.json");
/**
 * What the copy holds: everything the scripts read (their own code, `src/` for the types and
 * schemas they import, the pin, the package files and TypeScript's settings). Nothing else, so no
 * `.env` file or other local file is copied next to code built from Orca's source.
 */
export const COPIED_PATHS: readonly string[] = [
  PIN_FILE,
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "scripts",
  "src",
];
/** The temporary folder's name, before the random part. */
const FOLDER_PREFIX = "better-orca-mcp-drift-";

/** The parts of the bump's temporary folder. */
export interface Workspace {
  /** The folder itself. */
  readonly root: string;
  /** The copy of the repository the scripts run in. */
  readonly repository: string;
  /** Where the tarballs are downloaded. */
  readonly downloads: string;
  /** The scripts' temporary directory. */
  readonly temporary: string;
  /** Where the catalog preview is written. */
  readonly preview: string;
}

/** Which regenerated outputs a real run copies back. */
export interface RegeneratedOutputs {
  readonly catalogs: boolean;
  readonly vendored: boolean;
}

/**
 * Creates the temporary folder, private to this user, with a copy of the repository whose
 * `node_modules` links to the repository's own.
 *
 * @param repositoryRoot - The repository to copy.
 * @param parent - The directory to create the folder in.
 * @returns The folder's parts.
 */
export function createWorkspace(repositoryRoot: string, parent: string): Workspace {
  const root = mkdtempSync(join(parent, FOLDER_PREFIX));
  const workspace: Workspace = {
    root,
    repository: join(root, "repository"),
    downloads: join(root, "downloads"),
    temporary: join(root, "tmp"),
    preview: join(root, "catalog-preview"),
  };
  for (const path of COPIED_PATHS) {
    cpSync(join(repositoryRoot, path), join(workspace.repository, path), { recursive: true });
  }
  symlinkSync(join(repositoryRoot, "node_modules"), join(workspace.repository, "node_modules"));
  for (const directory of [workspace.downloads, workspace.temporary, workspace.preview]) {
    mkdirSync(directory);
  }
  return workspace;
}

/**
 * Copies the new pin, and each output the unmodified scripts regenerated, from the copy into the
 * repository. Nothing else is copied: never the entry list, never a candidate build.
 *
 * @param workspace - The bump's folder.
 * @param repositoryRoot - The repository.
 * @param outputs - Which outputs were regenerated.
 */
export function applyResults(
  workspace: Workspace,
  repositoryRoot: string,
  outputs: RegeneratedOutputs,
): void {
  const copy = (path: string) =>
    cpSync(join(workspace.repository, path), join(repositoryRoot, path), { recursive: true });
  copy(PIN_FILE);
  if (outputs.catalogs) {
    copy(CATALOG_FILES.cli);
    copy(CATALOG_FILES.rpc);
  }
  if (outputs.vendored) {
    // The vendoring script replaces the directory's contents, so a file it no longer writes goes.
    rmSync(join(repositoryRoot, VENDORED_DIRECTORY), { recursive: true, force: true });
    copy(VENDORED_DIRECTORY);
  }
}
