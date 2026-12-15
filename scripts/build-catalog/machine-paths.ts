/**
 * Refuses generated text that holds a path from the machine it was built on. The catalog is
 * committed to a public repository, so a path or user name that leaks into it would be published.
 */

/**
 * Placeholder paths in Orca's own command examples at the pin. The catalog copies examples as
 * Orca registers them, so these two are allowed exactly; any other home-directory path fails.
 */
export const ORCA_PLACEHOLDER_PATHS: readonly string[] = [
  // src/cli/specs/project.ts: an example of `project setup-existing-folder`.
  "/home/me/orca",
  // src/cli/specs/search.ts: an example of `search`.
  "/Users/me/orca",
];

/**
 * Temporary roots every machine of a kind shares. They name no machine, and Orca's own help text
 * mentions `/tmp` (src/cli/specs/plugin-view.ts:13, `plugin open`), so they are not refused on
 * their own, though on Linux `tmpdir()` is `/tmp`. A path under one is refused when it is, or is
 * under, another of this machine's paths, such as the Orca checkout when `ORCA_SOURCE_DIR` puts it
 * there, or when it holds the user name as a segment.
 */
const SHARED_TEMPORARY_ROOTS: ReadonlySet<string> = new Set(["/tmp", "/private/tmp", "/var/tmp"]);

/** A home-directory path on macOS or Linux: `/Users/<name>` or `/home/<name>`. */
const HOME_DIRECTORY_PATH = /\/(?:Users|home)\/[^/\s"'`]+/;

/** The directories of the machine the catalog is built on. */
export interface BuildDirectories {
  /** The user's home directory. */
  readonly home: string;
  /** The temporary directory, `tmpdir()`. */
  readonly temporary: string;
  /**
   * The Orca checkout: in the user's cache directory by default (`~/Library/Caches` on macOS,
   * `$XDG_CACHE_HOME` or `~/.cache` elsewhere, `%LOCALAPPDATA%` on Windows), or wherever
   * `ORCA_SOURCE_DIR` names. A cache directory a variable moves out of the home directory is
   * covered because the checkout is listed by its own path.
   */
  readonly checkout: string;
  /** This repository. */
  readonly repository: string;
}

/**
 * Every path that names this machine: its build directories, and each with its symbolic links
 * resolved too (on macOS `tmpdir()` sits under `/var`, which is a link to `/private/var`).
 *
 * @param directories - The build directories.
 * @param resolveLinks - Resolves a path's symbolic links, as `realpathSync` does.
 * @returns The paths, each once.
 */
export function listMachinePaths(
  directories: BuildDirectories,
  resolveLinks: (path: string) => string,
): string[] {
  const { home, temporary, checkout, repository } = directories;
  const paths = [home, temporary, checkout, repository];
  return [...new Set([...paths, ...paths.map(resolveLinks)])];
}

/** This machine's paths and user name, which must never appear. */
export interface MachineIdentity {
  /** Absolute paths: the home and temp directories, the Orca checkout, this repository. */
  readonly paths: readonly string[];
  /** The local user name. */
  readonly userName: string;
}

/**
 * Throws when the text names this machine: one of its paths, its user name as a path segment, or
 * any home-directory path outside {@link ORCA_PLACEHOLDER_PATHS}. The message names the rule,
 * never the text found.
 *
 * @param text - The generated text.
 * @param machine - This machine's paths and user name.
 * @throws Error when the text holds a path from this machine.
 */
export function assertNoMachinePaths(text: string, machine: MachineIdentity): void {
  const unlisted = ORCA_PLACEHOLDER_PATHS.reduce(
    (remaining, placeholder) => remaining.replaceAll(placeholder, ""),
    text,
  );
  const identifying = machine.paths.filter((path) => !SHARED_TEMPORARY_ROOTS.has(path));
  if (identifying.some((path) => path.length > 1 && unlisted.includes(path))) {
    throw new Error("The generated catalog holds a path from this machine.");
  }
  if (machine.userName !== "" && hasUserNameSegment(unlisted, machine.userName)) {
    throw new Error("The generated catalog holds this machine's user name in a path.");
  }
  if (HOME_DIRECTORY_PATH.test(unlisted)) {
    throw new Error("The generated catalog holds a home-directory path that is not allowed.");
  }
}

/** Whether a user name appears as a whole path segment, with `/` or `\` on both sides. */
function hasUserNameSegment(text: string, userName: string): boolean {
  return text.includes(`/${userName}/`) || text.includes(`\\${userName}\\`);
}
