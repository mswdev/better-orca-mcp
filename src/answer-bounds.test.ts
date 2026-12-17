import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANSWER_PATH_NAMES } from "./test-support/answers/answer-paths.js";
import { ANSWER_SHAPES } from "./test-support/answers/answer-shapes.js";

/**
 * No answer this server accepts ends the process: a child process with the heap of a 1 GiB
 * container sends every shape of answer, at each path's cap, through the real path from the
 * answer's bytes to `orca_run_read`'s result, behind the real gate and audit log
 * (`test-support/answers/bounds-child.ts`). Each call must end in a value or a refusal, and the
 * child must exit 0. A second run sends the largest answers by every path that takes a slot at once.
 */

/**
 * The heap of the image's Node in a container limited to 1 GiB: `docker run -m 1g` with the
 * image's `node:24-bookworm-slim` reports a `heap_size_limit` of 560 MiB, and `--max-heap-size`
 * sets that same limit on any machine.
 */
const CONTAINER_HEAP_MIB = 560;

/** How long one child may take; the slowest path takes about a minute on a laptop. */
const CHILD_TIME_LIMIT_MS = 180_000;

/** Time to bundle the child, and each test. */
const BUILD_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = CHILD_TIME_LIMIT_MS + BUILD_TIMEOUT_MS;

/** Calls by each path at once in the combined run: half the most CLI calls one target runs. */
const CALLS_AT_ONCE = 16;

/** The shapes the combined run sends: the costliest whole strings to hold and to redact. */
const COMBINED_SHAPES = [
  "one ASCII string with one two-byte character",
  "one string of web addresses with a token",
];

/** Where the bundled child is written, beside the other builds tests make. */
const BUILD_PARENT = join("node_modules", ".cache");
const CHILD_SOURCE = new URL("./test-support/answers/bounds-child.ts", import.meta.url).pathname;

/**
 * The bundle loads CommonJS dependencies (the MCP SDK's), which call `require`; an ES module
 * bundle has none of its own.
 */
const REQUIRE_BANNER =
  "import { createRequire as createRequireForBundle } from 'node:module'; " +
  "const require = createRequireForBundle(import.meta.url);";

/** What a call may end in: a value, this server's refusal, or Orca's own error. */
const ENDINGS = [
  "value",
  "internal/reply_too_large",
  "orca_error/worktree_list_failed",
  "orca_error/invalid_runtime_response",
];

/**
 * Row breaks other than a line feed count as line feeds do: an answer of more than the budget of
 * them is refused on every path, and one just under it is read.
 */
const ROW_BREAK_ENDINGS: Readonly<Record<string, string>> = {
  "one string of carriage returns": "internal/reply_too_large",
  "one string of unescaped line separators": "internal/reply_too_large",
  "one string of 14-character rows ending in a carriage return, up to the budget": "value",
  "one string of 1-character rows ending in an unescaped line separator, up to the budget": "value",
};

/** The same answers in a CLI error's `data`: refused alike, or read as Orca's error. */
const ROW_BREAK_ERROR_ENDINGS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(ROW_BREAK_ENDINGS).map(([shape, ending]) => [
    shape,
    ending === "value" ? "orca_error/worktree_list_failed" : ending,
  ]),
);

/** How some shapes must end on some paths: long strings are read, millions of values are not. */
const EXPECTED_ENDINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "CLI answer": {
    "one string of prose": "value",
    "one string of two-byte characters": "value",
    "empty objects": "internal/reply_too_large",
    "one string of line breaks": "internal/reply_too_large",
    "arrays nested 10,000 deep": "internal/reply_too_large",
    "arrays of a million zeros, each ending in the next": "internal/reply_too_large",
    ...ROW_BREAK_ENDINGS,
  },
  "CLI error data": ROW_BREAK_ERROR_ENDINGS,
  "staged native answer": {
    "one string of prose": "value",
    "one-character strings": "internal/reply_too_large",
    "arrays of a million zeros, each ending in the next": "internal/reply_too_large",
    ...ROW_BREAK_ENDINGS,
  },
  "one-frame native answer": ROW_BREAK_ENDINGS,
  "CLI answer past the cap": { "one string of prose": "internal/reply_too_large" },
  "staged native answer past the cap": { "one string of prose": "internal/reply_too_large" },
  "local native answer": {
    "one string of prose": "value",
    "empty objects": "internal/reply_too_large",
    "one string of line breaks": "internal/reply_too_large",
    "arrays of a million zeros, each ending in the next": "internal/reply_too_large",
    ...ROW_BREAK_ENDINGS,
  },
  "local native answer past the cap": { "one string of prose": "internal/reply_too_large" },
};

/** One case the child reports. */
interface CaseLine {
  readonly path: string;
  readonly shape: string;
  readonly result: string;
}

let buildDirectory = "";

beforeAll(async () => {
  mkdirSync(BUILD_PARENT, { recursive: true });
  buildDirectory = resolve(mkdtempSync(join(BUILD_PARENT, "answer-bounds-")));
  await build({
    entryPoints: [CHILD_SOURCE],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: join(buildDirectory, "bounds-child.mjs"),
    banner: { js: REQUIRE_BANNER },
    logLevel: "silent",
  });
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  rmSync(buildDirectory, { recursive: true, force: true });
});

/** Runs the child with the container's heap and the given arguments. */
function runChild(args: readonly string[]) {
  const script = join(buildDirectory, "bounds-child.mjs");
  return spawnSync(process.execPath, [`--max-heap-size=${CONTAINER_HEAP_MIB}`, script, ...args], {
    encoding: "utf8",
    timeout: CHILD_TIME_LIMIT_MS,
    env: { PATH: process.env.PATH },
  });
}

/** The cases the child reported, one JSON line each. */
function casesOf(stdout: string): CaseLine[] {
  return stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as CaseLine);
}

/** The result of one shape among the reported cases. */
function resultOf(cases: readonly CaseLine[], shape: string): string | undefined {
  return cases.find((line) => line.shape === shape)?.result;
}

describe("the answer bounds", () => {
  it.each(ANSWER_PATH_NAMES)(
    "ends every shape of %s in a value or a refusal, within the heap of a small container",
    (path) => {
      const run = runChild(["--path", path]);

      expect({ status: run.status, signal: run.signal, stderr: run.stderr }).toEqual({
        status: 0,
        signal: null,
        stderr: "",
      });
      const cases = casesOf(run.stdout);
      expect(cases.map((line) => line.shape)).toEqual(ANSWER_SHAPES.map((shape) => shape.name));
      for (const line of cases) {
        expect(ENDINGS, `${line.shape}: ${line.result}`).toContain(line.result);
      }
      for (const [shape, result] of Object.entries(EXPECTED_ENDINGS[path] ?? {})) {
        expect(resultOf(cases, shape), shape).toBe(result);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it.each(COMBINED_SHAPES)(
    `ends ${CALLS_AT_ONCE} CLI, staged and local answers each of %s at once within the heap`,
    (shape) => {
      const run = runChild(["--together", `${CALLS_AT_ONCE}`, "--shape", shape]);

      expect({ status: run.status, signal: run.signal, stderr: run.stderr }).toEqual({
        status: 0,
        signal: null,
        stderr: "",
      });
      for (const result of casesOf(run.stdout)[0]?.result.split(" ") ?? []) {
        expect(ENDINGS).toContain(result);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
