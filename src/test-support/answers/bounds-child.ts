import { monitorEventLoopDelay } from "node:perf_hooks";
import { type AnswerPaths, openAnswerPaths, type PathOutcome } from "./answer-paths.js";
import { ANSWER_SHAPES, type AnswerShape } from "./answer-shapes.js";

/**
 * The child process of the answer bounds test: it sends every shape, at each path's cap, through
 * this server's real path from the answer's bytes to `orca_run_read`'s result, one at a time, and
 * exits 0 when all are done. The test runs it with the heap a 1 GiB container gives Node, so an
 * answer that costs too much memory ends it with a fatal error. It prints one JSON line per case:
 * the path, the shape, how the call ended, its time, the longest the event loop was held, the
 * peak resident memory so far and the heap in use, never a value.
 *
 * Arguments narrow the run: `--path <name>` keeps the path of that name, and `--shape <name>` the
 * shapes whose names contain the text. `--together <count>` instead sends each kept shape, at
 * the smallest cap of the CLI, staged and local paths, by `count` calls of each, all at once.
 */

/** Bytes in a mebibyte, for the report. */
const MEBIBYTE = 1_048_576;
/** `resourceUsage().maxRSS` counts kibibytes. */
const KIBIBYTE = 1024;
/** The event loop's delay is sampled this often, in milliseconds. */
const LOOP_SAMPLE_MS = 10;
/** Samples to wait for before a case is reported, so its last stall is recorded. */
const LOOP_SAMPLES_TO_WAIT = 2;
/** The histogram counts nanoseconds. */
const NANOSECONDS_PER_MILLISECOND = 1_000_000;

/** How long the event loop was held, at most, since the last case. */
const loopDelay = monitorEventLoopDelay({ resolution: LOOP_SAMPLE_MS });
loopDelay.enable();

/** The paths the combined run sends by; its answers fit the smallest of their caps. */
const TOGETHER_PATHS: readonly string[] = [
  "CLI answer",
  "staged native answer",
  "local native answer",
];

/** The value of `--name` among the arguments, if given. */
function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** How a call ended, in one word: `value`, or the error's code and Orca code. */
function resultOf(outcome: PathOutcome): string {
  return outcome.isError ? `${outcome.code}/${outcome.orcaCode ?? "-"}` : "value";
}

/** One case: which path and shape, and how its call ended. */
interface CaseEnding {
  readonly path: string;
  readonly shape: string;
  readonly result: string;
}

/**
 * One case's report line. A stall is recorded only when the histogram's timer next fires, so the
 * report waits for {@link LOOP_SAMPLES_TO_WAIT} of its samples first.
 */
async function report(ending: CaseEnding, startedAt: number): Promise<void> {
  const ms = Math.round(performance.now() - startedAt);
  await new Promise((resolve) => setTimeout(resolve, LOOP_SAMPLE_MS * LOOP_SAMPLES_TO_WAIT));
  const line = {
    ...ending,
    ms,
    loopHeldMs: Math.round(loopDelay.max / NANOSECONDS_PER_MILLISECOND),
    peakRssMiB: Math.round((process.resourceUsage().maxRSS * KIBIBYTE) / MEBIBYTE),
    heapMiB: Math.round(process.memoryUsage().heapUsed / MEBIBYTE),
  };
  console.log(JSON.stringify(line));
  loopDelay.reset();
}

/** Runs every path and shape the arguments keep, one call at a time. */
async function runOneByOne(
  answerPaths: AnswerPaths,
  shapes: readonly AnswerShape[],
): Promise<void> {
  const pathName = argument("path");
  const paths = answerPaths.paths.filter(
    (each) => pathName === undefined || each.name === pathName,
  );
  for (const path of paths) {
    for (const shape of shapes) {
      const startedAt = performance.now();
      const outcome = await path.run(shape.build(path.shapeBytes));
      await report({ path: path.name, shape: shape.name, result: resultOf(outcome) }, startedAt);
    }
  }
}

/** Sends each kept shape by the CLI, staged and local paths, `count` calls each, all at once. */
async function runTogether(
  answerPaths: AnswerPaths,
  shapes: readonly AnswerShape[],
  count: number,
): Promise<void> {
  const bytes = Math.min(
    ...answerPaths.paths
      .filter((path) => TOGETHER_PATHS.includes(path.name))
      .map((path) => path.shapeBytes),
  );
  for (const shape of shapes) {
    const startedAt = performance.now();
    const outcomes = await answerPaths.together(shape.build(bytes), count);
    const results = [...new Set(outcomes.map(resultOf))].join(" ");
    const path = `${count} CLI, ${count} staged and ${count} local at once`;
    await report({ path, shape: shape.name, result: results }, startedAt);
  }
}

/** Runs every case that the arguments keep. */
async function main(): Promise<void> {
  const shapeFilter = argument("shape") ?? "";
  const shapes = ANSWER_SHAPES.filter((each) => each.name.includes(shapeFilter));
  const together = argument("together");
  const answerPaths = await openAnswerPaths();
  if (together === undefined) {
    await runOneByOne(answerPaths, shapes);
  } else {
    await runTogether(answerPaths, shapes, Number(together));
  }
  await answerPaths.close();
}

await main();
