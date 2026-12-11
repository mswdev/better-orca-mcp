/**
 * Builds the sandbox self-check (`self-check.ts`) as one more entry point beside a product build,
 * the way the product's own entry points are built, so it runs the engine as the bundle has it.
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsup";

/** The name of the built self-check, beside `index.js` and `sandbox-worker.js`. */
export const SELF_CHECK_FILE_NAME = "sandbox-self-check.js";

/** The self-check's source. */
const SELF_CHECK_SOURCE = fileURLToPath(new URL("./self-check.ts", import.meta.url));

/**
 * Builds the self-check into a directory that already holds a product build, leaving the rest of
 * the directory as it is.
 *
 * @param outDir - The build directory; it must sit where the bundle's external imports resolve.
 * @returns The built file's path.
 */
export async function buildSandboxSelfCheck(outDir: string): Promise<string> {
  await build({
    config: false,
    entry: { "sandbox-self-check": SELF_CHECK_SOURCE },
    format: ["esm"],
    target: "node24",
    splitting: false,
    clean: false,
    sourcemap: false,
    dts: false,
    silent: true,
    removeNodeProtocol: false,
    outDir,
  });
  return join(outDir, SELF_CHECK_FILE_NAME);
}
