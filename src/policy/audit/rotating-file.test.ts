import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DATA_FILE_MODE } from "../../config/data-layout.js";
import { RotatingFile, rotatedPath } from "./rotating-file.js";

const PERMISSION_BITS = 0o777;
const WIDE_MODE = 0o644;
/** A directory whose entries can be read but not created, renamed or removed. */
const READ_ONLY_DIRECTORY_MODE = 0o500;
const OWNER_DIRECTORY_MODE = 0o700;
/** Root ignores directory permissions, so the read-only directory test cannot fail as root. */
const IS_ROOT = process.getuid?.() === 0;
const LINE = "0123456789\n";
const LINE_BYTES = Buffer.byteLength(LINE);

let directory: string;
let path: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "audit-rotation-"));
  path = join(directory, "audit.log");
});

afterEach(async () => {
  await chmod(directory, OWNER_DIRECTORY_MODE);
  await rm(directory, { recursive: true, force: true });
});

async function modeOf(file: string): Promise<number> {
  return (await stat(file)).mode & PERMISSION_BITS;
}

async function appendLines(file: RotatingFile, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await file.append(LINE);
  }
}

describe("RotatingFile", () => {
  it("creates the file with mode 0600", async () => {
    const file = new RotatingFile({ path, maxBytes: 1024, keptFiles: 2 });

    await file.append(LINE);

    expect(await readFile(path, "utf8")).toBe(LINE);
    expect(await modeOf(path)).toBe(DATA_FILE_MODE);
  });

  it("narrows an existing file's mode to 0600", async () => {
    await writeFile(path, "");
    await chmod(path, WIDE_MODE);
    const file = new RotatingFile({ path, maxBytes: 1024, keptFiles: 2 });

    await file.append(LINE);

    expect(await modeOf(path)).toBe(DATA_FILE_MODE);
  });

  it("rotates before a write would pass the limit", async () => {
    const file = new RotatingFile({ path, maxBytes: LINE_BYTES * 2, keptFiles: 2 });

    await appendLines(file, 3);

    expect(await readFile(path, "utf8")).toBe(LINE);
    expect(await readFile(rotatedPath(path, 1), "utf8")).toBe(LINE + LINE);
  });

  it("keeps only the configured number of rotated files, newest first", async () => {
    const texts = ["a\n", "b\n", "c\n", "d\n"];
    const file = new RotatingFile({ path, maxBytes: Buffer.byteLength("a\n"), keptFiles: 2 });

    for (const text of texts) {
      await file.append(text);
    }

    expect((await readdir(directory)).sort()).toEqual(["audit.log", "audit.log.1", "audit.log.2"]);
    expect(await readFile(path, "utf8")).toBe("d\n");
    expect(await readFile(rotatedPath(path, 1), "utf8")).toBe("c\n");
    expect(await readFile(rotatedPath(path, 2), "utf8")).toBe("b\n");
  });

  it("keeps every rotated file at mode 0600", async () => {
    const file = new RotatingFile({ path, maxBytes: LINE_BYTES, keptFiles: 2 });

    await appendLines(file, 3);

    expect(await modeOf(rotatedPath(path, 1))).toBe(DATA_FILE_MODE);
    expect(await modeOf(rotatedPath(path, 2))).toBe(DATA_FILE_MODE);
  });

  it("writes a text larger than the limit whole, to a fresh file", async () => {
    const file = new RotatingFile({ path, maxBytes: 4, keptFiles: 1 });

    await file.append(LINE);
    await file.append(LINE);

    expect(await readFile(path, "utf8")).toBe(LINE);
    expect(await readFile(rotatedPath(path, 1), "utf8")).toBe(LINE);
  });

  it("serializes concurrent appends so none is lost", async () => {
    const file = new RotatingFile({ path, maxBytes: LINE_BYTES * 3, keptFiles: 5 });

    await Promise.all(Array.from({ length: 9 }, () => file.append(LINE)));

    const files = await readdir(directory);
    const contents = await Promise.all(
      files.map((name) => readFile(join(directory, name), "utf8")),
    );
    expect(contents.join("")).toBe(LINE.repeat(9));
  });

  it("closes once every append already started has finished", async () => {
    const file = new RotatingFile({ path, maxBytes: 1024, keptFiles: 2 });
    const appends = [file.append(LINE), file.append(LINE)];

    await file.close();

    expect(await readFile(path, "utf8")).toBe(LINE.repeat(2));
    await Promise.all(appends);
  });

  it("closes even when an append in flight fails", async () => {
    const file = new RotatingFile({
      path: join(directory, "missing", "audit.log"),
      maxBytes: 64,
      keptFiles: 1,
    });
    const failed = file.append(LINE).catch((error: unknown) => error);

    await expect(file.close()).resolves.toBeUndefined();
    expect(await failed).toMatchObject({ code: "ENOENT" });
  });

  it("rejects when the directory is missing, and keeps working once it exists", async () => {
    const subdirectory = join(directory, "later");
    const file = new RotatingFile({
      path: join(subdirectory, "audit.log"),
      maxBytes: 64,
      keptFiles: 1,
    });

    await expect(file.append(LINE)).rejects.toMatchObject({ code: "ENOENT" });
    await mkdir(subdirectory);
    await file.append(LINE);

    expect(await readFile(join(subdirectory, "audit.log"), "utf8")).toBe(LINE);
  });

  it("rejects when the file cannot be inspected", async () => {
    const file = new RotatingFile({ path: join(path, "child.log"), maxBytes: 64, keptFiles: 1 });
    await writeFile(path, "a file where a directory should be");

    await expect(file.append(LINE)).rejects.toMatchObject({ code: "ENOTDIR" });
  });

  it.skipIf(IS_ROOT)("rejects when a rotated file cannot be moved", async () => {
    const file = new RotatingFile({ path, maxBytes: LINE_BYTES, keptFiles: 2 });
    await file.append(LINE);
    await writeFile(rotatedPath(path, 1), LINE);
    await chmod(directory, READ_ONLY_DIRECTORY_MODE);

    const result = file.append(LINE);

    await expect(result).rejects.toMatchObject({ code: expect.stringMatching(/EACCES|EPERM/) });
  });
});
