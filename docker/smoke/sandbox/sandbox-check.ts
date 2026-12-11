/**
 * Phase 1 check that the code-mode sandbox works inside the image: the image's own
 * `dist/sandbox-worker.js` starts, and the QuickJS WebAssembly file loads from the image's
 * `node_modules`. The sandbox self-check is built on the host, copied into a stopped container
 * beside the image's bundle, and run there as the server user with no network. Its host is a
 * stand-in with fixed answers, so nothing reaches Orca.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSandboxSelfCheck } from "../../../src/test-support/sandbox/build-self-check.js";
import { dockerOutput, runDocker } from "../docker-cli.js";
import { expectThat, tailLines } from "../report.js";
import type { SmokeRun } from "../resources.js";

/** Beside the image's own `index.js` and `sandbox-worker.js`, so it finds the worker by name. */
const IN_IMAGE_PATH = "/app/dist/sandbox-self-check.js";
/** Starting Node and a worker takes well under this. */
const SELF_CHECK_TIMEOUT_MS = 60_000;
/** Lines of a failed self-check's error output shown in the failure message. */
const FAILURE_TAIL_LINES = 20;

/** The one JSON line the self-check prints. */
interface SelfCheckReport {
  passed: boolean;
  outcome: unknown;
  calls: string[];
}

/**
 * Builds the sandbox self-check and runs it inside the image.
 *
 * @param run - The smoke run whose image is checked.
 * @returns How the script ended, for the report line.
 * @throws SmokeFailure when the self-check does not pass.
 */
export async function checkSandboxRunsScript(run: SmokeRun): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), "better-orca-mcp-sandbox-"));
  try {
    const selfCheck = await buildSandboxSelfCheck(scratch);
    return runSelfCheckInImage(run, selfCheck);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Copies the built self-check into a new container and runs it. `docker cp` works whether or not
 * the Docker daemon shares this machine's file system; the container is removed afterwards.
 *
 * @param run - The smoke run whose image and label are used.
 * @param selfCheck - Path of the built self-check on this machine.
 * @returns The script's host calls, for the report line.
 */
function runSelfCheckInImage(run: SmokeRun, selfCheck: string): string {
  const created = ["create", ...run.labelArguments(), "--network", "none", "--entrypoint", "node"];
  const container = dockerOutput([...created, run.imageTag, IN_IMAGE_PATH]);
  try {
    dockerOutput(["cp", selfCheck, `${container}:${IN_IMAGE_PATH}`]);
    const result = runDocker(["start", "--attach", container], {
      timeoutMs: SELF_CHECK_TIMEOUT_MS,
    });
    expectThat(
      result.status === 0,
      `the self-check exited with ${result.status}:\n${tailLines(`${result.stdout}\n${result.stderr}`, FAILURE_TAIL_LINES)}`,
    );
    const report = JSON.parse(result.stdout.trim()) as SelfCheckReport;
    expectThat(report.passed, `the script ended with ${JSON.stringify(report.outcome)}`);
    return report.calls.join(", ");
  } finally {
    runDocker(["rm", "--force", container]);
  }
}
