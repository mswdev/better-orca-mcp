import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findExposedSecretFiles, resolveSecret } from "./secrets.js";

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
      "TOKEN_FILE names a secret file that is empty",
    );
  });

  it("names only the variable when the file is missing", () => {
    expect(() =>
      resolveSecret({ name: "TOKEN", value: undefined, file: "/nonexistent/secret" }),
    ).toThrow(/^TOKEN_FILE names a secret file that could not be read$/);
  });
});

describe("findExposedSecretFiles", () => {
  const directories: string[] = [];
  const unix = { platform: "linux" } as const;

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** Writes an obviously fake secret with the given mode and returns its path. */
  function secretFileWithMode(mode: number): string {
    const directory = mkdtempSync(join(tmpdir(), "secret-mode-test-"));
    directories.push(directory);
    const path = join(directory, "secret");
    writeFileSync(path, "fake-secret-for-tests");
    chmodSync(path, mode);
    return path;
  }

  it.each([0o644, 0o640, 0o604, 0o444, 0o660])(
    "warns about a file of mode %o, naming the setting and the mode only",
    (mode) => {
      const path = secretFileWithMode(mode);

      const warnings = findExposedSecretFiles({ MCP_HTTP_BEARER_TOKEN_FILE: path }, unix);

      expect(warnings).toEqual([
        `MCP_HTTP_BEARER_TOKEN_FILE names a secret file open to other users (mode 0${mode.toString(8)}); make it readable by its owner only, for example with chmod 600`,
      ]);
      expect(warnings.join("")).not.toContain(path);
      expect(warnings.join("")).not.toContain("fake-secret-for-tests");
    },
  );

  it.each([0o600, 0o400])(
    "says nothing about a file of mode %o, open to its owner only",
    (mode) => {
      const path = secretFileWithMode(mode);

      expect(findExposedSecretFiles({ MCP_OAUTH_OPERATOR_PASSWORD_FILE: path }, unix)).toEqual([]);
    },
  );

  it("follows a link to a secret mounted read-only for its owner, as containers mount them", () => {
    const target = secretFileWithMode(0o400);
    const link = join(directories[0] ?? "", "linked-secret");
    symlinkSync(target, link);

    expect(findExposedSecretFiles({ MCP_HTTP_BEARER_TOKEN_FILE: link }, unix)).toEqual([]);
  });

  it("checks each secret file setting", () => {
    const open = secretFileWithMode(0o644);
    const variables = { MCP_HTTP_BEARER_TOKEN_FILE: open, MCP_OAUTH_OPERATOR_PASSWORD_FILE: open };

    const warnings = findExposedSecretFiles(variables, unix);

    expect(warnings.map((warning) => warning.split(" ")[0])).toEqual([
      "MCP_HTTP_BEARER_TOKEN_FILE",
      "MCP_OAUTH_OPERATOR_PASSWORD_FILE",
    ]);
  });

  it("says nothing about an unset, empty or unreadable setting", () => {
    const variables = {
      MCP_HTTP_BEARER_TOKEN_FILE: "",
      MCP_OAUTH_OPERATOR_PASSWORD_FILE: "/nonexistent/secret",
    };

    expect(findExposedSecretFiles(variables, unix)).toEqual([]);
    expect(findExposedSecretFiles({}, unix)).toEqual([]);
  });

  it("checks nothing on Windows", () => {
    const readMode = () => 0o100644;

    const warnings = findExposedSecretFiles(
      { MCP_HTTP_BEARER_TOKEN_FILE: "C:\\secrets\\token" },
      { platform: "win32", readMode },
    );

    expect(warnings).toEqual([]);
  });

  it("reads the real process by default", () => {
    const path = secretFileWithMode(0o600);

    expect(findExposedSecretFiles({ MCP_HTTP_BEARER_TOKEN_FILE: path })).toEqual([]);
  });
});
