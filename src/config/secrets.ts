import { readFileSync } from "node:fs";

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
    throw new Error(`${source.name}_FILE: the secret file is empty`);
  }
  return content;
}

/** Reads the file, replacing any filesystem error with a message that names only the variable. */
function readSecretFile(name: string, path: string, readFile: SecretFileReader): string {
  try {
    return readFile(path);
  } catch {
    throw new Error(`${name}_FILE: the secret file could not be read`);
  }
}
