import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WatchedSource } from "./entries.js";
import { assertWatchedSources, fileFingerprint } from "./watched-sources.js";

const MODULE = "src/cli/runtime/connection/transport.ts";
const TEXT = "export const line = 1;\n";

let checkout: string | undefined;
afterEach(() => {
  if (checkout !== undefined) {
    rmSync(checkout, { recursive: true, force: true });
    checkout = undefined;
  }
});

/** A checkout holding one file with the text given. */
function checkoutWith(text: string): string {
  checkout = mkdtempSync(join(tmpdir(), "watched-"));
  const path = join(checkout, MODULE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return checkout;
}

/** The entry for the file, with the hash given. */
function watchedWith(sha256: string): WatchedSource[] {
  const dependent = "src/backend/native/backend/local-socket-request.ts";
  return [{ module: MODULE, dependent, note: "the reading loop is copied", sha256 }];
}

describe("fileFingerprint", () => {
  it("is the SHA-256 of the text's UTF-8 bytes", () => {
    expect(fileFingerprint("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("assertWatchedSources", () => {
  it("passes while every watched file has its recorded hash", () => {
    const root = checkoutWith(TEXT);

    expect(() => assertWatchedSources(root, watchedWith(fileFingerprint(TEXT)))).not.toThrow();
  });

  it("names a changed file, what depends on it and its new hash", () => {
    const changed = `${TEXT}// one more line\n`;
    const root = checkoutWith(changed);

    const checking = () => assertWatchedSources(root, watchedWith(fileFingerprint(TEXT)));

    expect(checking).toThrow(`${MODULE} (the reading loop is copied): ${fileFingerprint(changed)}`);
  });

  it("refuses an entry that awaits its first review", () => {
    const root = checkoutWith(TEXT);

    expect(() => assertWatchedSources(root, watchedWith(""))).toThrow(fileFingerprint(TEXT));
  });
});
