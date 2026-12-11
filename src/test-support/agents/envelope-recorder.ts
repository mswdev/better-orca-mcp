/**
 * TEST SUPPORT ONLY: writes scrubbed CLI answers as fixtures, one JSON file per interesting answer.
 * Recording is opt-in: it runs only when {@link RECORD_ENVELOPES_ENV} is `1`, so ordinary runs
 * (local and CI) never rewrite files. In the harness, pass the variable to the test command in the
 * runner container and copy `envelopes/` out of the container afterwards.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandPath } from "../orca-cli.js";
import { scrubEnvelope } from "./envelope-scrubber.js";
import type { HarnessAnswer } from "./harness-client.js";

/** Set to `1` to write fixtures while the integration tests run. */
export const RECORD_ENVELOPES_ENV = "BETTER_ORCA_MCP_RECORD_ENVELOPES";
/** Where fixtures go: `src/test-support/agents/envelopes/`. */
export const ENVELOPES_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), "envelopes");
/** Fixture names are kebab-case words, so they are safe as file names. */
const FIXTURE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const JSON_INDENT = 2;

/** What a fixture file holds. */
export interface EnvelopeFixture {
  /** The command words, without flags or values, as in `orca agent list`. */
  command: string;
  /** The arguments, scrubbed like the envelope. */
  args: unknown;
  exitCode: number | null;
  envelope: unknown;
}

/**
 * Builds the fixture for one answer. Arguments and envelope share one placeholder numbering, so
 * a handle passed in `--terminal` matches the same handle in the result.
 *
 * @param answer - One CLI answer from the harness.
 * @returns The fixture, ready to write.
 */
export function envelopeFixture(answer: HarnessAnswer): EnvelopeFixture {
  const scrubbed = scrubEnvelope({ args: answer.args, envelope: answer.envelope }) as {
    args: unknown;
    envelope: unknown;
  };
  return {
    command: `orca ${commandPath(answer.args)}`,
    args: scrubbed.args,
    exitCode: answer.exitCode,
    envelope: scrubbed.envelope,
  };
}

/**
 * Writes one answer as `envelopes/<name>.json` when recording is on; does nothing otherwise.
 *
 * @param name - A kebab-case fixture name, such as `orchestration-send-delivered`.
 * @param answer - One CLI answer from the harness.
 * @throws Error when the name is not kebab-case.
 */
export function recordEnvelope(name: string, answer: HarnessAnswer): void {
  if (!FIXTURE_NAME_PATTERN.test(name)) {
    throw new Error(`fixture name must be kebab-case: ${name}`);
  }
  if (process.env[RECORD_ENVELOPES_ENV] !== "1") {
    return;
  }
  mkdirSync(ENVELOPES_DIRECTORY, { recursive: true });
  const text = `${JSON.stringify(envelopeFixture(answer), null, JSON_INDENT)}\n`;
  writeFileSync(join(ENVELOPES_DIRECTORY, `${name}.json`), text);
}
