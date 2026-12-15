import { readFileSync, statSync } from "node:fs";

/** Reads a secret file's text; injectable for tests. */
export type SecretFileReader = (path: string) => string;

/** The two ways one secret can be supplied: inline, or as a path in `<name>_FILE`. */
export interface SecretSource {
  /** Variable name of the inline form, used in error messages (never the value). */
  name: string;
  /** Inline value from `<name>`, if set. */
  value: string | undefined;
  /** Path from `<name>_FILE`, if set. */
  file: string | undefined;
}

/** A single trailing line break, which editors and `echo` add to secret files. */
const TRAILING_LINE_BREAK = /\r?\n$/;

/** Reads a UTF-8 secret file. */
const readUtf8File: SecretFileReader = (path) => readFileSync(path, "utf8");

/**
 * Returns the secret from whichever form is set, reading the file form from disk.
 * Callers must have checked already that at most one form is set.
 *
 * @param source - The variable name and both forms.
 * @param readFile - Reads the secret file; the real filesystem outside tests.
 * @returns The secret, or `undefined` when neither form is set.
 * @throws Error naming `<name>_FILE` when the file cannot be read or is empty. The message never
 *   contains the secret or the file's contents.
 */
export function resolveSecret(
  source: SecretSource,
  readFile: SecretFileReader = readUtf8File,
): string | undefined {
  if (source.file === undefined) {
    return source.value;
  }
  const content = readSecretFile(source.name, source.file, readFile).replace(
    TRAILING_LINE_BREAK,
    "",
  );
  if (content.length === 0) {
    throw new Error(`${source.name}_FILE names a secret file that is empty`);
  }
  return content;
}

/** Reads the file, replacing any filesystem error with a message that names only the variable. */
function readSecretFile(name: string, path: string, readFile: SecretFileReader): string {
  try {
    return readFile(path);
  } catch {
    throw new Error(`${name}_FILE names a secret file that could not be read`);
  }
}

/** Reads a file's mode, following symbolic links; injectable for tests. */
export type FileModeReader = (path: string) => number;

/** Where the secret-file check runs; both default to the real process. */
export interface SecretFileCheckOptions {
  /** The platform; Windows has no Unix modes, so nothing is checked there. */
  readonly platform?: NodeJS.Platform;
  /** Reads a file's mode. */
  readonly readMode?: FileModeReader;
}

/** The settings that name a secret file. */
export const SECRET_FILE_SETTINGS = [
  "MCP_HTTP_BEARER_TOKEN_FILE",
  "MCP_OAUTH_OPERATOR_PASSWORD_FILE",
] as const;

/** Permission bits for the file's group and for every other user. */
const GROUP_AND_OTHER_PERMISSIONS = 0o077;
/** The permission bits of a mode, without the file type. */
const PERMISSION_BITS = 0o777;
const OCTAL = 8;
const MODE_DIGITS = 4;

/**
 * Finds the `*_FILE` settings whose file its group or other users may open, as `ssh` refuses a
 * private key that is: anyone who can read the file holds the secret. The mode is read through
 * symbolic links, because mounted secrets (Docker, Kubernetes) are often links, and a secret
 * mounted read-only for its owner alone (0400 or 0600) is not reported. A file that cannot be
 * read was already refused when the configuration was loaded, so it is not reported here.
 *
 * @param variables - Raw variables, as the configuration was loaded from.
 * @param options - Platform and mode reader; the real process by default.
 * @returns One warning per such setting. It names the setting and the mode, never the path or
 *   anything in the file.
 */
export function findExposedSecretFiles(
  variables: Record<string, string | undefined>,
  options: SecretFileCheckOptions = {},
): string[] {
  if ((options.platform ?? process.platform) === "win32") {
    return [];
  }
  const readMode = options.readMode ?? readFileMode;
  return SECRET_FILE_SETTINGS.flatMap((setting) => {
    const mode = modeOf(variables[setting], readMode);
    if (mode === undefined || (mode & GROUP_AND_OTHER_PERMISSIONS) === 0) {
      return [];
    }
    const shown = (mode & PERMISSION_BITS).toString(OCTAL).padStart(MODE_DIGITS, "0");
    return [
      `${setting} names a secret file open to other users (mode ${shown}); make it readable by its owner only, for example with chmod 600`,
    ];
  });
}

/** Reads a file's mode through links. */
const readFileMode: FileModeReader = (path) => statSync(path).mode;

/** The mode of the file a setting names, or `undefined` when unset or unreadable. */
function modeOf(path: string | undefined, readMode: FileModeReader): number | undefined {
  if (path === undefined || path === "") {
    return undefined;
  }
  try {
    return readMode(path);
  } catch {
    return undefined;
  }
}
