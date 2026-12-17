import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVER_VERSION } from "./version.js";

/** Reads a JSON file at the repository's root. */
function readRootJson(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
}

describe("SERVER_VERSION", () => {
  it("matches the version declared in package.json", () => {
    const pkg = readRootJson("package.json");

    expect(pkg).toMatchObject({ version: SERVER_VERSION });
  });

  it("matches both places package-lock.json states the root package's version", () => {
    const lock = readRootJson("package-lock.json");

    expect(lock).toMatchObject({
      version: SERVER_VERSION,
      packages: { "": { version: SERVER_VERSION } },
    });
  });
});
