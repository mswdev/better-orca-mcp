import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SERVER_VERSION } from "./version.js";

/** Inside the repository, so the bundle's external imports resolve; far from orca-pin.json. */
const BUILD_PARENT = join("node_modules", ".cache");
const BUILD_TIMEOUT_MS = 60_000;
const EXECUTABLE_MODE = 0o755;
/** What an Orca with no saved pairings answers to `environment list --json`. */
const EMPTY_ENVIRONMENT_LIST = JSON.stringify({
  id: "local",
  ok: true,
  result: { environments: [] },
  _meta: { runtimeId: "local" },
});

let buildDirectory = "";

/** A stand-in Orca CLI that answers every command with an empty environment list. */
function writeFakeCli(directory: string): string {
  const path = join(directory, "fake-orca");
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' '${EMPTY_ENVIRONMENT_LIST}'\n`);
  chmodSync(path, EXECUTABLE_MODE);
  return path;
}

/**
 * Runs the built entry point from the system's temporary directory, as the image's defaults would:
 * HTTP with no token or opt-out, which the server itself refuses. Only the given variables and
 * PATH reach it, so no ambient Orca variable does, and the fake CLI stands in for Orca.
 */
function runBuiltEntry(argv: readonly string[]) {
  return spawnSync(process.execPath, [join(buildDirectory, "index.js"), ...argv], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      MCP_TRANSPORT: "http",
      ORCA_CLI_PATH: writeFakeCli(buildDirectory),
      ORCA_MCP_DATA_DIR: join(buildDirectory, "data"),
    },
  });
}

beforeAll(async () => {
  mkdirSync(BUILD_PARENT, { recursive: true });
  buildDirectory = resolve(mkdtempSync(join(BUILD_PARENT, "entry-build-")));
  // The project's own tsup.config.ts, with only the output directory changed.
  await build({ outDir: buildDirectory, silent: true });
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  rmSync(buildDirectory, { recursive: true, force: true });
});

describe("the built entry point, run from another directory", () => {
  it("prints the version", () => {
    const run = runBuiltEntry(["--version"]);

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(`${SERVER_VERSION}\n`);
  });

  it("runs doctor --json without transport settings and reports no targets", () => {
    const run = runBuiltEntry(["doctor", "--json"]);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ targets: [] });
  });

  it("runs pair list --json without transport settings and lists nothing", () => {
    const run = runBuiltEntry(["pair", "list", "--json"]);

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ targets: [], skipped: [] });
  });

  it("still refuses to start the HTTP server without authentication", () => {
    const run = runBuiltEntry([]);

    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("MCP_HTTP_BEARER_TOKEN");
  });
});
