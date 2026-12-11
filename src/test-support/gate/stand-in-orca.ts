/**
 * TEST SUPPORT ONLY: a stand-in Orca CLI for tests that start real processes. It answers
 * `environment list`, `status` and `worktree ps` with recorded envelopes, refuses anything else,
 * and logs each run's arguments and `ORCA_USER_DATA_PATH` to a file the test reads. It reaches
 * no Orca.
 */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadCliFixture } from "../cli-fakes.js";

const EXECUTABLE_MODE = 0o755;

/** The recorded envelopes the stand-in prints. */
export interface StandInAnswers {
  /** For `environment list --json`; the recorded single `harness` pairing by default. */
  readonly environmentList?: string;
  /** For `status --json`; the recorded healthy paired status by default. */
  readonly status?: string;
  /** For `worktree ps --json`; an empty listing by default. */
  readonly worktreePs?: string;
}

/** One run of the stand-in, as it logged it. */
export interface StandInRun {
  readonly argv: string[];
  readonly orcaUserDataPath: string | null;
}

/** Where the stand-in is and where it logs. */
export interface StandInOrca {
  /** The executable to pass as `ORCA_CLI_PATH`. */
  readonly path: string;
  /** Every run so far, in order. */
  runs(): StandInRun[];
}

const EMPTY_WORKTREE_PS = JSON.stringify({
  id: "local",
  ok: true,
  result: {
    worktrees: [],
    totalCount: 0,
    truncated: false,
    hostScope: { hostIds: ["local"], omittedHostIds: [] },
  },
});

const UNKNOWN_COMMAND = JSON.stringify({
  id: "local",
  ok: false,
  error: { code: "unknown_command", message: "Unknown command." },
});

/**
 * Writes the stand-in into a directory.
 *
 * @param directory - A fresh temporary directory.
 * @param answers - Envelopes to print instead of the defaults.
 * @returns The executable's path and a reader for its log.
 */
export function writeStandInOrca(directory: string, answers: StandInAnswers = {}): StandInOrca {
  const logPath = join(directory, "stand-in-runs.jsonl");
  const scriptPath = join(directory, "stand-in-orca.mjs");
  const envelopes = {
    environmentList: answers.environmentList ?? loadCliFixture("environment-list").stdout,
    status: answers.status ?? loadCliFixture("status-paired").stdout,
    worktreePs: answers.worktreePs ?? EMPTY_WORKTREE_PS,
    unknown: UNKNOWN_COMMAND,
  };
  writeFileSync(scriptPath, standInScript(logPath, envelopes));
  const path = join(directory, "stand-in-orca");
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`);
  chmodSync(path, EXECUTABLE_MODE);
  writeFileSync(logPath, "");
  const runs = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as StandInRun);
  return { path, runs };
}

/** The stand-in's source: log the run, then print the envelope for its command. */
function standInScript(logPath: string, envelopes: Record<string, string>): string {
  return `import { appendFileSync } from "node:fs";
const envelopes = ${JSON.stringify(envelopes)};
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ argv, orcaUserDataPath: process.env.ORCA_USER_DATA_PATH ?? null }) + "\\n");
const words = argv.filter((argument) => !argument.startsWith("--"));
const command = words.slice(0, 2).join(" ");
const answer =
  command === "environment list" ? envelopes.environmentList
  : words[0] === "status" ? envelopes.status
  : command === "worktree ps" ? envelopes.worktreePs
  : envelopes.unknown;
process.stdout.write(answer.trim() + "\\n");
process.exitCode = answer === envelopes.unknown ? 1 : 0;
`;
}
