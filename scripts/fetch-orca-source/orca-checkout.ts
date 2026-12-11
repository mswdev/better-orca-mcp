/**
 * A clean checkout of Orca's source at the commit pinned in `orca-pin.json`, kept in a cache
 * directory outside this repository. The vendoring script reads it, and so can any later tool
 * that needs Orca's source at the pin. Nothing here writes inside this repository or changes an
 * existing checkout: a checkout that is present is only verified, and a new one is fetched into
 * a scratch directory and renamed into place once it verifies.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadOrcaPin, type OrcaPin } from "../../src/config/orca-pin.js";
import { gitEnvironment } from "./git-environment.js";

const run = promisify(execFile);

/** Names the checkout directory; when unset, {@link defaultCheckoutDirectory} is used. */
export const ORCA_SOURCE_DIR_ENV = "BETTER_ORCA_MCP_ORCA_SOURCE_DIR";
/** Orca's public repository. */
export const ORCA_REPOSITORY_URL = "https://github.com/stablyai/orca.git";
/** Random bytes in a scratch directory's name, so parallel fetches never share one. */
const SCRATCH_SUFFIX_BYTES = 4;
/** Room for git's output: `git status` on a dirty tree can be long. */
const GIT_OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024;
/** The mode of a parent directory this helper creates: only its owner may use it. */
const PRIVATE_DIRECTORY_MODE = 0o700;
/** Permission bits that let the group or other users change a directory's entries. */
const GROUP_OR_OTHER_WRITE = 0o022;

/** This repository's root: two levels above this file. */
export const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The default checkout location: under the system temp directory, named after the pinned commit
 * so a new pin never reuses an old checkout.
 *
 * @param pin - The pinned release.
 * @returns An absolute path.
 */
export function defaultCheckoutDirectory(pin: OrcaPin): string {
  return join(tmpdir(), "better-orca-mcp", `orca-${pin.commit}`);
}

/**
 * Where the checkout lives: {@link ORCA_SOURCE_DIR_ENV} when set, else the default.
 *
 * @param pin - The pinned release.
 * @param environment - The variables to read; the process's own by default.
 * @returns An absolute path.
 * @throws Error when the path is inside this repository.
 */
export function checkoutDirectory(
  pin: OrcaPin,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const configured = environment[ORCA_SOURCE_DIR_ENV]?.trim();
  const directory = configured ? resolve(configured) : defaultCheckoutDirectory(pin);
  if (isInside(directory, REPOSITORY_ROOT)) {
    throw new Error(`${ORCA_SOURCE_DIR_ENV} must name a directory outside this repository.`);
  }
  return directory;
}

/**
 * Returns a verified checkout of Orca at the pinned commit, fetching it first when the directory
 * does not exist yet. An existing directory is never changed: when it is not a clean checkout of
 * the pinned commit this throws, and the operator removes it or points the variable elsewhere.
 *
 * @param pin - The pinned release; the repository's `orca-pin.json` by default.
 * @returns The checkout's absolute path.
 * @throws Error when fetching fails or the checkout does not verify.
 */
export async function ensureOrcaCheckout(pin: OrcaPin = loadOrcaPin()): Promise<string> {
  const directory = checkoutDirectory(pin);
  ensurePrivateParent(directory);
  if (existsSync(directory)) {
    await verifyCheckout(directory, pin);
    return directory;
  }
  await fetchCheckout(directory, pin);
  return directory;
}

/**
 * Creates the checkout's parent directory, private to this user, when it is missing, and refuses
 * one that another user could change: it must be a real directory (not a symlink), owned by this
 * user, and not writable by the group or others. The default location is under the temp
 * directory, which other users share on some systems; without this check one of them could
 * create the parent first and swap the checkout after it verifies.
 *
 * @param directory - The checkout directory.
 * @throws Error when the parent is not private to this user.
 */
export function ensurePrivateParent(directory: string): void {
  const parent = dirname(directory);
  mkdirSync(parent, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  // Windows has no POSIX owner or mode bits here, and its temp directory is per user.
  if (process.getuid === undefined) {
    return;
  }
  const stats = lstatSync(parent);
  const isPrivate = (stats.mode & GROUP_OR_OTHER_WRITE) === 0 && stats.uid === process.getuid();
  if (!stats.isDirectory() || !isPrivate) {
    throw new Error(
      "The Orca source directory's parent must be a directory owned by this user that others cannot write to.",
    );
  }
}

/**
 * Checks that a directory is the root of a git checkout whose HEAD is the pinned commit and
 * whose working tree has no changes or untracked files. It only reads.
 *
 * @param directory - The checkout.
 * @param pin - The pinned release.
 * @throws Error naming the first check that failed.
 */
export async function verifyCheckout(directory: string, pin: OrcaPin): Promise<void> {
  const topLevel = await git(directory, ["rev-parse", "--show-toplevel"]);
  if (realpathSync(topLevel) !== realpathSync(directory)) {
    throw new Error(`The Orca source directory is not the root of a git checkout.`);
  }
  const head = await git(directory, ["rev-parse", "HEAD"]);
  if (head !== pin.commit) {
    throw new Error(
      `The Orca checkout is at another commit; it must be ${pin.tag} (${pin.commit}).`,
    );
  }
  const changes = await git(directory, ["status", "--porcelain", "--untracked-files=all"]);
  if (changes !== "") {
    throw new Error("The Orca checkout has local changes or untracked files.");
  }
}

/** Fetches the pinned commit into a scratch directory, verifies it, then renames it into place. */
async function fetchCheckout(directory: string, pin: OrcaPin): Promise<void> {
  const scratch = `${directory}.partial-${randomBytes(SCRATCH_SUFFIX_BYTES).toString("hex")}`;
  try {
    mkdirSync(scratch);
    await git(scratch, ["init", "--quiet"]);
    await git(scratch, ["fetch", "--quiet", "--depth=1", ORCA_REPOSITORY_URL, pin.commit]);
    await git(scratch, ["-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"]);
    await verifyCheckout(scratch, pin);
    renameSync(scratch, directory);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Runs git in a directory and returns its trimmed standard output. Git gets an allow-listed
 * environment, so a `GIT_DIR` or similar inherited from a hook or `git rebase -x` cannot point
 * it at another repository.
 */
async function git(directory: string, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await run("git", ["-C", directory, ...args], {
      encoding: "utf8",
      maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
      env: gitEnvironment(),
    });
    return stdout.trim();
  } catch {
    // Node's error repeats the whole command line; name the git subcommand only.
    throw new Error(`git ${args[0]} failed in the Orca source directory.`);
  }
}

/** True when `path` is `parent` or inside it. */
function isInside(path: string, parent: string): boolean {
  const fromParent = relative(parent, path);
  const isAbove = fromParent === ".." || fromParent.startsWith(`..${sep}`);
  return !isAbove && !isAbsolute(fromParent);
}
