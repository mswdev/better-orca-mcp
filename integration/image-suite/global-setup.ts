/**
 * Runs once before the image suite's test files, inside the runner: starts the results file
 * afresh, so the host's secret scan reads only what this run received.
 */
import { rmSync } from "node:fs";
import { RESULTS_PATH } from "./product-client.js";

/** Removes the previous run's results. */
export function setup(): void {
  rmSync(RESULTS_PATH, { force: true });
}
