import { appendFile, chmod, rename, rm, stat } from "node:fs/promises";
import { DATA_FILE_MODE } from "../../config/data-layout.js";

/**
 * A small size-rotated append-only file for the audit log. It is written here rather than taken
 * from a library so that every append reports its own success or failure (the gate refuses a call
 * whose decision reached no destination), every file is mode 0600 whatever the umask or an older
 * file's mode, and no native or new dependency is needed.
 *
 * Layout: the active file at `path`, older files at `path.1` (newest) to `path.<keptFiles>`.
 * Appends are serialized, so a rotation never interleaves with a write.
 */

/** Where and how much to keep. */
export interface RotatingFileOptions {
  /** Absolute path of the active file. Its directory must exist (`ensureDataLayout` creates it). */
  readonly path: string;
  /** Rotate before an append would take the active file past this many bytes. */
  readonly maxBytes: number;
  /** How many rotated files to keep besides the active one; at least 1. */
  readonly keptFiles: number;
}

/** Appends lines to a size-rotated file. */
export class RotatingFile {
  /** The previous append; each append waits for it, whether it succeeded or not. */
  private queue: Promise<void> = Promise.resolve();

  /**
   * @param options - The active file's path and the rotation limits.
   */
  constructor(private readonly options: RotatingFileOptions) {}

  /**
   * Appends text, rotating first when the active file would grow past its limit. A single text
   * larger than the limit is still written whole, to a fresh file.
   *
   * @param text - The text to append, usually one line ending in a newline.
   * @returns Resolves once the text is in the file.
   * @throws Error from the filesystem when the text could not be written.
   */
  append(text: string): Promise<void> {
    const write = this.queue.then(() => this.write(text));
    this.queue = write.catch(() => undefined);
    return write;
  }

  /**
   * Waits for every append already started to finish. The file holds no open handle between
   * appends (each one opens, writes and closes it), so this is all closing needs to do.
   *
   * @returns Resolves once no append is in flight, whether the appends succeeded or not.
   */
  async close(): Promise<void> {
    await this.queue;
  }

  /** One append, run only after every earlier one has finished. */
  private async write(text: string): Promise<void> {
    const { path, maxBytes } = this.options;
    const size = await sizeOf(path);
    if (size > 0 && size + Buffer.byteLength(text) > maxBytes) {
      await this.rotate();
    }
    await appendFile(path, text, { mode: DATA_FILE_MODE });
    // The creation mode is filtered by the umask and ignored for a file that already exists.
    await chmod(path, DATA_FILE_MODE);
  }

  /** Shifts every file one place older, dropping the oldest. */
  private async rotate(): Promise<void> {
    const { path, keptFiles } = this.options;
    await rm(rotatedPath(path, keptFiles), { force: true });
    for (let index = keptFiles - 1; index >= 1; index -= 1) {
      await renameIfPresent(rotatedPath(path, index), rotatedPath(path, index + 1));
    }
    await rename(path, rotatedPath(path, 1));
  }
}

/**
 * The path of one rotated file.
 *
 * @param path - The active file's path.
 * @param index - 1 for the newest rotated file.
 * @returns `<path>.<index>`.
 */
export function rotatedPath(path: string, index: number): string {
  return `${path}.${index}`;
}

/** The size of a file, or 0 when it does not exist yet. */
async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if (isMissingFileError(error)) {
      return 0;
    }
    throw error;
  }
}

/** Renames a file that may not exist yet. */
async function renameIfPresent(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    if (!isMissingFileError(error)) {
      throw error;
    }
  }
}

/** Whether a filesystem error says the file does not exist. */
function isMissingFileError(error: unknown): boolean {
  // Node filesystem calls always reject with an Error that carries a `code`.
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}
