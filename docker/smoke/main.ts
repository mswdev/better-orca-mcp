/**
 * Production image smoke test (`npm run image:smoke`).
 *
 * Builds the image for the Docker host's own platform, runs phase 1 (the image itself), phase 2
 * (the HTTP transport) and phase 3 (OAuth, with a full sign-in from a client container), stops at
 * the first failed check, and always removes every container and the image it created. It needs
 * Docker with Buildx and reaches no Orca.
 *
 *   npm run image:smoke                 every phase
 *   npm run image:smoke -- --phase=1    phase 1 only
 */
import { readBuildInputs } from "../build-inputs.js";
import { buildImage, checkArchitecture, hostPlatform } from "./image.js";
import { runPhaseThree } from "./oauth/phase-3.js";
import { runPhaseOne } from "./phase-1.js";
import { runPhaseTwo } from "./phase-2.js";
import { check, printLine, printSection, SmokeFailure } from "./report.js";
import { SmokeRun } from "./resources.js";

const EXIT_PASSED = 0;
const EXIT_FAILED = 1;
/** Exit status after an interrupt, as a shell reports SIGINT. */
const EXIT_INTERRUPTED = 130;
const PHASE_ONE_ONLY_FLAG = "--phase=1";
const MILLISECONDS_PER_SECOND = 1_000;

/**
 * Builds the image and runs the requested phases.
 *
 * @param run - This run's resources.
 * @param isPhaseOneOnly - Skip phase 2.
 */
async function buildAndCheck(run: SmokeRun, isPhaseOneOnly: boolean): Promise<void> {
  const inputs = readBuildInputs();
  const platform = hostPlatform();
  printLine(`better-orca-mcp image smoke test, run ${run.id}`);
  printSection(`Build ${run.imageTag} for ${platform}`);
  await check("image builds", () => {
    const started = Date.now();
    buildImage(run, inputs, platform);
    return `${Math.round((Date.now() - started) / MILLISECONDS_PER_SECOND)} s`;
  });
  await check(`the image is for ${platform}`, () => checkArchitecture(run, platform));
  await runPhaseOne({ run, inputs });
  if (!isPhaseOneOnly) {
    await runPhaseTwo(run);
    await runPhaseThree(run);
  }
}

/**
 * Prints why the run failed. A smoke failure carries its own explanation; anything else is a
 * defect in the test itself, shown with its message only.
 *
 * @param error - What stopped the run.
 */
function printFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const kind = error instanceof SmokeFailure ? "FAILED" : "ERROR";
  printLine("");
  printLine(`${kind}: ${message}`);
}

/**
 * Removes this run's resources if the process is interrupted.
 *
 * @param run - This run's resources.
 */
function cleanUpOnInterrupt(run: SmokeRun): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      printSection("Interrupted: cleaning up");
      run.cleanUp();
      process.exit(EXIT_INTERRUPTED);
    });
  }
}

/**
 * Runs the smoke test and returns the process exit status.
 *
 * @returns 0 when every check passed, 1 otherwise.
 */
async function main(): Promise<number> {
  const run = new SmokeRun();
  cleanUpOnInterrupt(run);
  let status = EXIT_PASSED;
  try {
    await buildAndCheck(run, process.argv.slice(2).includes(PHASE_ONE_ONLY_FLAG));
  } catch (error) {
    printFailure(error);
    status = EXIT_FAILED;
  }
  printSection("Cleanup");
  run.cleanUp();
  printSection(status === EXIT_PASSED ? "Result: PASSED" : "Result: FAILED");
  return status;
}

process.exitCode = await main();
