/**
 * The engine as the bundle has it: builds the product with its own tsup configuration into a
 * scratch directory, adds the sandbox self-check beside it, and runs that with Node from another
 * directory. This proves the built worker file is found next to the bundle and the QuickJS
 * WebAssembly file loads from the installed package, not from the source tree.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "tsup";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSandboxSelfCheck } from "../../test-support/sandbox/build-self-check.js";

const run = promisify(execFile);

/** Building with esbuild and starting Node takes a few seconds; allow for a slow machine. */
const BUNDLE_TEST_TIMEOUT_MS = 120_000;

/**
 * Inside `node_modules`, so the bundle's external imports resolve from it as they do from `dist/`,
 * and ignored by git and Biome.
 */
const SCRATCH_PARENT = join(process.cwd(), "node_modules", ".cache");

let outDir: string;
let selfCheckFile: string;

beforeAll(async () => {
  await mkdir(SCRATCH_PARENT, { recursive: true });
  outDir = await mkdtemp(join(SCRATCH_PARENT, "sandbox-bundle-"));
  await build({ outDir, silent: true });
  selfCheckFile = await buildSandboxSelfCheck(outDir);
}, BUNDLE_TEST_TIMEOUT_MS);

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

describe("the sandbox in the built bundle", () => {
  it("builds the worker as its own file and keeps QuickJS out of the bundle", async () => {
    const files = await readdir(outDir);
    const worker = await readFile(join(outDir, "sandbox-worker.js"), "utf8");

    expect(files).toEqual(expect.arrayContaining(["index.js", "sandbox-worker.js"]));
    expect(files.filter((file) => file.endsWith(".wasm"))).toEqual([]);
    expect(worker).toContain("@jitl/quickjs-wasmfile-release-sync");
  });

  it(
    "runs a script through the built worker, from another directory, with no environment",
    async () => {
      const { stdout } = await run(process.execPath, [selfCheckFile], { cwd: tmpdir(), env: {} });

      expect(JSON.parse(stdout)).toEqual({
        passed: true,
        outcome: {
          status: "completed",
          result: { targets: 1, found: 1, described: "cli:worktree list", ran: true },
        },
        calls: ["targets:succeeded", "search:succeeded", "describe:succeeded", "run:succeeded"],
        output: ["targets 1"],
      });
    },
    BUNDLE_TEST_TIMEOUT_MS,
  );
});
