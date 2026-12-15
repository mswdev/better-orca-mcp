import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The redactor's work stays within the memory and time a small container gives it, on the largest
 * inputs a paired runtime can send: a child process with a fixed heap redacts each of them at both
 * levels (`test-support/redaction/bounds-child.ts`) and must exit 0 in time.
 */

/**
 * The heap of the image's Node in a container limited to 1 GB: `docker run -m 1g` with the
 * image's `node:24-bookworm-slim` reports a `heap_size_limit` of 560 MiB, and `--max-heap-size`
 * sets that same limit on any machine.
 */
const CONTAINER_HEAP_MIB = 560;

/** How long the child may take; it takes about 6 seconds on a laptop. */
const CHILD_TIME_LIMIT_MS = 30_000;

/** Time to bundle the child, and the whole test. */
const BUILD_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = CHILD_TIME_LIMIT_MS + BUILD_TIMEOUT_MS;

/** Where the bundled child is written, beside the other builds tests make. */
const BUILD_PARENT = join("node_modules", ".cache");
const CHILD_SOURCE = new URL("./test-support/redaction/bounds-child.ts", import.meta.url).pathname;

let buildDirectory = "";

beforeAll(async () => {
  mkdirSync(BUILD_PARENT, { recursive: true });
  buildDirectory = resolve(mkdtempSync(join(BUILD_PARENT, "redaction-bounds-")));
  await build({
    entryPoints: [CHILD_SOURCE],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(buildDirectory, "bounds-child.mjs"),
    logLevel: "silent",
  });
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  rmSync(buildDirectory, { recursive: true, force: true });
});

describe("the redactor's bounds", () => {
  it(
    "redacts every large input at both levels within the heap and time of a small container",
    () => {
      const run = spawnSync(
        process.execPath,
        [`--max-heap-size=${CONTAINER_HEAP_MIB}`, join(buildDirectory, "bounds-child.mjs")],
        { encoding: "utf8", timeout: CHILD_TIME_LIMIT_MS, env: { PATH: process.env.PATH } },
      );

      expect({ status: run.status, signal: run.signal, stderr: run.stderr }).toEqual({
        status: 0,
        signal: null,
        stderr: "",
      });
    },
    TEST_TIMEOUT_MS,
  );
});
