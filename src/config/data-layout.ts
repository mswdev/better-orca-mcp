import { chmod, mkdir, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

/** Every directory under the data directory: only the server's own user may enter it. */
export const DATA_DIRECTORY_MODE = 0o700;
/** Every file under the data directory: only the server's own user may read or write it. */
export const DATA_FILE_MODE = 0o600;

/** Fixed names of the subdirectories under the data directory. */
export const DATA_SUBDIRECTORIES = {
  /** Orca CLI data, handed to the CLI as `ORCA_USER_DATA_PATH`; holds the saved pairings. */
  orca: "orca",
  /** The audit log. */
  audit: "audit",
  /** The OAuth grant store. */
  oauth: "oauth",
} as const;

/** Fixed names of the files the OAuth server keeps in its subdirectory. */
export const OAUTH_FILES = {
  /** The SQLite database of clients, grants, tokens, sessions and the login state. */
  database: "oauth.sqlite",
  /** The cookie-signing keys and the token-signing key set. */
  keys: "keys.json",
} as const;

/**
 * Absolute paths of the fixed layout under the server's data directory (`/data` in the image).
 * Pairings in `orca/` can run commands on their machines; treat the whole tree as a secret.
 */
export interface DataLayout {
  /** The data directory itself. */
  readonly root: string;
  /** Orca CLI data, including saved pairings (`orca-environments.json`). */
  readonly orca: string;
  /** Audit log directory. */
  readonly audit: string;
  /** OAuth grant store directory. */
  readonly oauth: string;
  /** The OAuth database file, inside {@link DataLayout.oauth}. */
  readonly oauthDatabase: string;
  /** The OAuth key file, inside {@link DataLayout.oauth}. */
  readonly oauthKeys: string;
}

/**
 * Computes the layout under a data directory without touching the filesystem.
 *
 * @param dataDirectory - Absolute path of the data directory.
 * @returns The absolute path of each part of the layout.
 * @throws Error when `dataDirectory` is not absolute.
 */
export function resolveDataLayout(dataDirectory: string): DataLayout {
  if (!isAbsolute(dataDirectory)) {
    throw new Error("The data directory must be an absolute path");
  }
  const oauth = join(dataDirectory, DATA_SUBDIRECTORIES.oauth);
  return {
    root: dataDirectory,
    orca: join(dataDirectory, DATA_SUBDIRECTORIES.orca),
    audit: join(dataDirectory, DATA_SUBDIRECTORIES.audit),
    oauth,
    oauthDatabase: join(oauth, OAUTH_FILES.database),
    oauthKeys: join(oauth, OAUTH_FILES.keys),
  };
}

/**
 * Creates the data directory and its subdirectories. Subdirectories are always set to
 * {@link DATA_DIRECTORY_MODE}, even if they already existed with wider permissions. The data
 * directory itself is created with that mode but left alone if it exists, because it is often
 * a mounted volume.
 *
 * @param dataDirectory - Absolute path of the data directory.
 * @returns The layout that now exists on disk.
 * @throws Error when the path is not absolute or a directory cannot be created.
 */
export async function ensureDataLayout(dataDirectory: string): Promise<DataLayout> {
  const layout = resolveDataLayout(dataDirectory);
  await mkdir(layout.root, { recursive: true, mode: DATA_DIRECTORY_MODE });
  for (const directory of [layout.orca, layout.audit, layout.oauth]) {
    await mkdir(directory, { recursive: true, mode: DATA_DIRECTORY_MODE });
    // mkdir's mode is filtered by the umask and ignored for existing directories.
    await chmod(directory, DATA_DIRECTORY_MODE);
  }
  return layout;
}

/** Permission bits for anyone but the owner: group and others. */
const GROUP_AND_OTHER_PERMISSIONS = 0o077;

/** The state of one directory of the data layout. It never carries the directory's path. */
export type DataDirectoryState =
  /** A directory only its owner may enter, as {@link ensureDataLayout} leaves it. */
  | "private"
  /** A directory its group or others may read or enter. */
  | "too_open"
  /** Nothing exists at the path. */
  | "missing"
  /** Something other than a directory exists at the path. */
  | "not_a_directory"
  /** The path could not be examined, for example for lack of permission on a parent. */
  | "unreadable";

/** The state of the data directory and of each of its subdirectories, by fixed name. */
export interface DataLayoutState {
  readonly root: DataDirectoryState;
  readonly orca: DataDirectoryState;
  readonly audit: DataDirectoryState;
  readonly oauth: DataDirectoryState;
}

/**
 * Examines the data directory and its subdirectories without changing anything, for `doctor`.
 * The result names states only, never paths, so it can be shown to an MCP client.
 *
 * @param dataDirectory - Absolute path of the data directory.
 * @returns The state of each directory of the layout.
 * @throws Error when the path is not absolute.
 */
export async function inspectDataLayout(dataDirectory: string): Promise<DataLayoutState> {
  const layout = resolveDataLayout(dataDirectory);
  const [root, orca, audit, oauth] = await Promise.all([
    inspectDirectory(layout.root),
    inspectDirectory(layout.orca),
    inspectDirectory(layout.audit),
    inspectDirectory(layout.oauth),
  ]);
  return { root, orca, audit, oauth };
}

/** One directory's state; never throws. */
async function inspectDirectory(path: string): Promise<DataDirectoryState> {
  try {
    const stats = await stat(path);
    if (!stats.isDirectory()) {
      return "not_a_directory";
    }
    return (stats.mode & GROUP_AND_OTHER_PERMISSIONS) === 0 ? "private" : "too_open";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable";
  }
}
