import * as fs from "node:fs/promises";
import { DATA_FILE_MODE } from "../../config/data-layout.js";

/**
 * A small size-rotated append-only file for the audit log. It is written here rather than taken
 * from a library so that every append reports its own success or failure (the gate refuses a call
 * whose decision the file could not take), every file is mode 0600 whatever the umask or an older
 * file's mode, and no native or new dependency is needed.
 *
 * Layout: the active file at `path`, older files at `path.1` (newest) to `path.<keptFiles>`.
 * Appends are serialized, so a rotation never interleaves with a write.
 *
 * Failure policy:
 * - An append that fails rejects, and the bytes it may have written are cut off again, so a
 *   failed append never leaves half a line for the next record to run into.
 * - A rotation that fails is reported to `onRotationFailure` and the text is appended to the
 *   active file anyway, past its size limit: a record is never dropped because the old files
 *   could not be moved. The next append tries to rotate again.
 * - Rotation shifts files only into the first free slot. A rotation that stopped half way leaves
 *   a free slot, and the next one fills it without removing anything, so retrying never drops a
 *   kept file; only a rotation with every slot taken removes the oldest.
 */

/** The filesystem calls a {@link RotatingFile} makes; `node:fs/promises` outside tests. */
export interface RotatingFileSystem {
  readonly stat: (path: string) => Promise<{ readonly size: number }>;
  readonly appendFile: (path: string, text: string, options: { mode: number }) => Promise<void>;
  readonly chmod: (path: string, mode: number) => Promise<void>;
  readonly truncate: (path: string, length: number) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string, options: { force: boolean }) => Promise<void>;
}

/** The real filesystem. */
const NODE_FILE_SYSTEM: RotatingFileSystem = {
  stat: fs.stat,
  appendFile: fs.appendFile,
  chmod: fs.chmod,
  truncate: fs.truncate,
  rename: fs.rename,
  rm: fs.rm,
};

/** Where and how much to keep. */
export interface RotatingFileOptions {
  /** Absolute path of the active file. Its directory must exist (`ensureDataLayout` creates it). */
  readonly path: string;
  /** Rotate before an append would take the active file past this many bytes. */
  readonly maxBytes: number;
  /** How many rotated files to keep besides the active one; at least 1. */
  readonly keptFiles: number;
  /** Told when a rotation fails; the append goes on. Never given the text being appended. */
  readonly onRotationFailure?: (error: unknown) => void;
  /** The filesystem; the real one by default. */
  readonly fileSystem?: RotatingFileSystem;
}

/** Appends lines to a size-rotated file. */
export class RotatingFile {
  /** The previous append; each append waits for it, whether it succeeded or not. */
  private queue: Promise<void> = Promise.resolve();
  private readonly fileSystem: RotatingFileSystem;

  /**
   * @param options - The active file's path, the rotation limits and the optional seams.
   */
  constructor(private readonly options: RotatingFileOptions) {
    this.fileSystem = options.fileSystem ?? NODE_FILE_SYSTEM;
  }

  /**
   * Appends text, rotating first when the active file would grow past its limit. A single text
   * larger than the limit is still written whole, to a fresh file.
   *
   * @param text - The text to append, usually one line ending in a newline.
   * @returns Resolves once the text is in the file.
   * @throws Error from the filesystem when the text could not be written; nothing of it is left
   *   in the file then, unless cutting it off failed too.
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
    let sizeBefore = await this.sizeOf(path);
    if (sizeBefore > 0 && sizeBefore + Buffer.byteLength(text) > maxBytes) {
      sizeBefore = (await this.rotatedOrReported()) ? 0 : sizeBefore;
    }
    await this.appendWhole(text, sizeBefore);
    // The creation mode is filtered by the umask and ignored for a file that already exists.
    await this.fileSystem.chmod(path, DATA_FILE_MODE);
  }

  /** Appends the text, or cuts the file back to its size before and rethrows. */
  private async appendWhole(text: string, sizeBefore: number): Promise<void> {
    const { path } = this.options;
    try {
      await this.fileSystem.appendFile(path, text, { mode: DATA_FILE_MODE });
    } catch (error) {
      // A full disk can fail a write part way through; the next record must start on a new line.
      await this.fileSystem.truncate(path, sizeBefore).catch(() => undefined);
      throw error;
    }
  }

  /** Rotates; on failure reports it and returns false, so the append still happens. */
  private async rotatedOrReported(): Promise<boolean> {
    try {
      await this.rotate();
      return true;
    } catch (error) {
      this.options.onRotationFailure?.(error);
      return false;
    }
  }

  /**
   * Shifts the files one place older up to the first free slot, then moves the active file to
   * `path.1`. Only when every slot is taken is the oldest removed to make room.
   */
  private async rotate(): Promise<void> {
    const { path, keptFiles } = this.options;
    const freeSlot = await this.firstFreeSlot();
    if (freeSlot === undefined) {
      await this.fileSystem.rm(rotatedPath(path, keptFiles), { force: true });
    }
    for (let index = (freeSlot ?? keptFiles) - 1; index >= 1; index -= 1) {
      await this.fileSystem.rename(rotatedPath(path, index), rotatedPath(path, index + 1));
    }
    await this.fileSystem.rename(path, rotatedPath(path, 1));
  }

  /** The lowest rotated slot with no file in it, or undefined when every slot is taken. */
  private async firstFreeSlot(): Promise<number | undefined> {
    for (let index = 1; index <= this.options.keptFiles; index += 1) {
      if (!(await this.exists(rotatedPath(this.options.path, index)))) {
        return index;
      }
    }
    return undefined;
  }

  /** The size of a file, or 0 when it does not exist yet. */
  private async sizeOf(path: string): Promise<number> {
    try {
      return (await this.fileSystem.stat(path)).size;
    } catch (error) {
      if (isMissingFileError(error)) {
        return 0;
      }
      throw error;
    }
  }

  /** Whether a file exists. */
  private async exists(path: string): Promise<boolean> {
    try {
      await this.fileSystem.stat(path);
      return true;
    } catch (error) {
      if (isMissingFileError(error)) {
        return false;
      }
      throw error;
    }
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

/** Whether a filesystem error says the file does not exist. */
function isMissingFileError(error: unknown): boolean {
  // Node filesystem calls always reject with an Error that carries a `code`.
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}
