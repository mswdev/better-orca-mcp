/**
 * Makes sure a clean checkout of Orca at the pinned commit exists outside this repository, and
 * prints its path. Set BETTER_ORCA_MCP_ORCA_SOURCE_DIR to choose the directory.
 *
 *   npx tsx scripts/fetch-orca-source/main.ts
 */
import { ensureOrcaCheckout } from "./orca-checkout.js";

try {
  process.stdout.write(`${await ensureOrcaCheckout()}\n`);
} catch (error) {
  process.stderr.write(`fetch-orca-source: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
}
