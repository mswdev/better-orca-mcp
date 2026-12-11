import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { permissionsOf } from "../../test-support/oauth-storage.js";
import { loadOrCreateOAuthKeys } from "./oauth-keys.js";

const PRIVATE_MODE = 0o600;
const WIDE_MODE = 0o644;
const MIN_COOKIE_KEY_LENGTH = 43;

describe("loadOrCreateOAuthKeys", () => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "oauth-keys-test-"));
    path = join(directory, "keys.json");
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("creates a cookie key and an RS256 signing key in a file with mode 0600", async () => {
    const keys = await loadOrCreateOAuthKeys(path);

    expect(keys.cookieKeys).toHaveLength(1);
    expect(keys.cookieKeys[0]?.length).toBeGreaterThanOrEqual(MIN_COOKIE_KEY_LENGTH);
    expect(keys.jwks.keys).toEqual([
      expect.objectContaining({ kty: "RSA", alg: "RS256", use: "sig", d: expect.any(String) }),
    ]);
    expect(permissionsOf(path)).toBe(PRIVATE_MODE);
    expect(readdirSync(directory)).toEqual(["keys.json"]);
  });

  it("reads the same keys on the next start, tightening the file's mode", async () => {
    const created = await loadOrCreateOAuthKeys(path);
    chmodSync(path, WIDE_MODE);

    const loaded = await loadOrCreateOAuthKeys(path);

    expect(loaded).toEqual(created);
    expect(permissionsOf(path)).toBe(PRIVATE_MODE);
  });

  it("gives two processes starting at once the same keys", async () => {
    const [first, second] = await Promise.all([
      loadOrCreateOAuthKeys(path),
      loadOrCreateOAuthKeys(path),
    ]);

    expect(second).toEqual(first);
    expect(readdirSync(directory)).toEqual(["keys.json"]);
  });

  it.each([
    ["not JSON", "{ secret-looking text"],
    ["not a key file", JSON.stringify({ version: 1, cookieKeys: [], jwks: { keys: [] } })],
  ])("refuses a file that is %s, naming the file but not quoting it", async (_case, text) => {
    writeFileSync(path, text);

    const error = await loadOrCreateOAuthKeys(path).then(
      () => undefined,
      (caught: Error) => caught,
    );

    expect(error?.message).toContain(`The OAuth key file ${path} is not valid`);
    expect(error?.message).not.toContain("secret-looking");
  });

  it("refuses a key file it cannot read, naming the file", async () => {
    const notADirectory = join(directory, "file");
    writeFileSync(notADirectory, "");

    const keyPath = join(notADirectory, "keys.json");

    await expect(loadOrCreateOAuthKeys(keyPath)).rejects.toThrow(
      `The OAuth key file ${keyPath} could not be read`,
    );
  });
});
