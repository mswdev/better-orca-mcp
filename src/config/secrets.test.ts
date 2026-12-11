import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveSecret } from "./secrets.js";

describe("resolveSecret", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** Writes a secret file in a fresh temporary directory and returns its path. */
  function writeSecretFile(content: string): string {
    const directory = mkdtempSync(join(tmpdir(), "secrets-test-"));
    directories.push(directory);
    const path = join(directory, "secret");
    writeFileSync(path, content);
    return path;
  }

  it("returns the inline value when no file is given", () => {
    expect(resolveSecret({ name: "TOKEN", value: "inline", file: undefined })).toBe("inline");
  });

  it("returns undefined when neither form is set", () => {
    expect(resolveSecret({ name: "TOKEN", value: undefined, file: undefined })).toBeUndefined();
  });

  it("reads a real file and drops one trailing CRLF", () => {
    const path = writeSecretFile("from-file\r\n");

    expect(resolveSecret({ name: "TOKEN", value: undefined, file: path })).toBe("from-file");
  });

  it("refuses an empty file", () => {
    const path = writeSecretFile("\n");

    expect(() => resolveSecret({ name: "TOKEN", value: undefined, file: path })).toThrow(
      "TOKEN_FILE: the secret file is empty",
    );
  });

  it("names only the variable when the file is missing", () => {
    expect(() =>
      resolveSecret({ name: "TOKEN", value: undefined, file: "/nonexistent/secret" }),
    ).toThrow(/^TOKEN_FILE: the secret file could not be read$/);
  });
});
