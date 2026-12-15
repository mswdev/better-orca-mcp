/**
 * TEST SUPPORT ONLY: recorded Orca CLI output and hand-written fakes for the CLI backend's
 * seams. The fixtures under `src/backend/cli/fixtures/` were recorded from the pinned
 * `orca-ide serve` in the integration harness and scrubbed: ids are placeholders, hostnames and
 * paths use example values, and no pairing code or token appears.
 */
import { readFileSync } from "node:fs";
import type {
  CliCommandRunner,
  CliInvocation,
  CliInvocationResult,
} from "../backend/cli/cli-invocation.js";
import type {
  ProcessRunner,
  ProcessRunRequest,
  ProcessRunResult,
} from "../backend/cli/process-runner.js";
import type { ServedRuntimes } from "../backend/cli/routed/second-runtime.js";

/**
 * A CLI backend's served runtimes with no allow-list and `local` served, as in stdio mode with
 * `ORCA_MCP_TARGETS` unset: every command that opens a second runtime runs, and the registry is
 * never read.
 */
export const EVERY_RUNTIME_SERVED: ServedRuntimes = {
  includesLocal: true,
  allowedTargets: undefined,
  inventory: () => Promise.reject(new Error("The registry is not read without an allow-list.")),
};

/** One recorded CLI run. */
export interface CliFixture {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const FIXTURE_DIRECTORY = new URL("../backend/cli/fixtures/", import.meta.url);

/**
 * Loads a recorded CLI run.
 *
 * @param name - The fixture's file name without `.json`, such as `status-paired`.
 * @returns The recorded exit code and output.
 */
export function loadCliFixture(name: string): CliFixture {
  return JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURE_DIRECTORY), "utf8")) as CliFixture;
}

/**
 * A process runner that answers every run with a recorded fixture, and keeps the requests.
 *
 * @param fixture - The run to replay.
 * @returns The runner and the requests it received.
 */
export function replayingProcessRunner(fixture: CliFixture): {
  runner: ProcessRunner;
  requests: ProcessRunRequest[];
} {
  const requests: ProcessRunRequest[] = [];
  const runner: ProcessRunner = async (request) => {
    requests.push(request);
    const result: ProcessRunResult = { outcome: "exited", ...fixture };
    return result;
  };
  return { runner, requests };
}

/** A command runner that answers from a queue of results and keeps every invocation. */
export class FakeCommandRunner implements CliCommandRunner {
  /** Every invocation received, in order. */
  readonly invocations: CliInvocation[] = [];
  private readonly answers: Array<CliInvocationResult | Error> = [];

  /**
   * Queues the next answer: a result to return or an error to throw.
   *
   * @param answer - The answer.
   * @returns This runner, for chaining.
   */
  answer(answer: CliInvocationResult | Error): this {
    this.answers.push(answer);
    return this;
  }

  /** {@inheritDoc CliCommandRunner.invoke} */
  async invoke(invocation: CliInvocation): Promise<CliInvocationResult> {
    this.invocations.push(invocation);
    const answer = this.answers.shift() ?? { result: null };
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  }
}
