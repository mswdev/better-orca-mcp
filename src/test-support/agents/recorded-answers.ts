/**
 * TEST SUPPORT ONLY: the recorded CLI answers in `./envelopes/` as unit-test fixtures. The
 * recorder scrubbed every id, hash and clock into a placeholder (`<uuid-3>`, `<hex-1>`,
 * `"<epoch-ms>"`, `<iso-time>`); this loader puts back values of the same shape, so the answers
 * parse as Orca sent them. The same placeholder always becomes the same value.
 */
import { readFileSync } from "node:fs";

const ENVELOPE_DIRECTORY = new URL("./envelopes/", import.meta.url);

/** The clock every `"<epoch-ms>"` placeholder becomes: 2026-01-01T00:00:00Z. */
export const RECORDED_EPOCH_MS = 1_767_225_600_000;
/** The time every `<iso-time>` placeholder becomes. */
export const RECORDED_ISO_TIME = "2026-01-01T00:00:00.000Z";

/** Digits in the last group of a UUID. */
const UUID_TAIL_LENGTH = 12;
/** Digits a `<hex-n>` placeholder becomes. */
const HEX_LENGTH = 8;
/** Radix of hexadecimal digits. */
const HEX_RADIX = 16;

/** One recorded run, as the recorder wrote it. */
export interface RecordedEnvelope {
  readonly command: string;
  readonly args: readonly string[];
  readonly envelope: {
    readonly ok: boolean;
    readonly result?: unknown;
    readonly error?: { readonly code: string; readonly message: string };
  };
  readonly exitCode: number | null;
}

/**
 * The UUID a `<uuid-n>` placeholder becomes.
 *
 * @param index - The placeholder's number.
 * @returns A valid version 4 UUID that ends in the number.
 * @example recordedUuid(2) // "00000000-0000-4000-8000-000000000002"
 */
export function recordedUuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(UUID_TAIL_LENGTH, "0")}`;
}

/**
 * Loads a recorded envelope with its placeholders replaced.
 *
 * @param name - The file name in `envelopes/`, without `.json`.
 * @returns The recorded run.
 */
export function loadRecordedEnvelope(name: string): RecordedEnvelope {
  const text = readFileSync(new URL(`${name}.json`, ENVELOPE_DIRECTORY), "utf8");
  return JSON.parse(restorePlaceholders(text)) as RecordedEnvelope;
}

/**
 * The `result` of a recorded envelope, as the backend hands it to the gate.
 *
 * @param name - The file name in `envelopes/`, without `.json`.
 * @returns The envelope's result.
 */
export function loadRecordedResult(name: string): unknown {
  return loadRecordedEnvelope(name).envelope.result;
}

/** Replaces each placeholder kind with a value of the shape Orca sends. */
function restorePlaceholders(text: string): string {
  return text
    .replaceAll('"<epoch-ms>"', String(RECORDED_EPOCH_MS))
    .replaceAll("<iso-time>", RECORDED_ISO_TIME)
    .replace(/<uuid-(\d+)>/g, (_match, index: string) => recordedUuid(Number(index)))
    .replace(/<hex-(\d+)>/g, (_match, index: string) =>
      Number(index).toString(HEX_RADIX).padStart(HEX_LENGTH, "0"),
    );
}

/** A recorded answer's agent rows, as tests change them. */
type AgentRows = Record<string, unknown>[];

/**
 * The agent rows of a recorded `agent list` answer.
 *
 * @param name - The envelope, for example `agent-list-terminal`.
 * @returns A fresh copy of its `agents`.
 */
export function recordedAgentRows(name: string): AgentRows {
  return (loadRecordedResult(name) as { agents: AgentRows }).agents;
}

/**
 * The recorded `agent list` answer with other rows.
 *
 * @param agents - The rows.
 * @returns The terminal recording's answer holding them.
 */
export function agentListAnswer(agents: AgentRows): Record<string, unknown> {
  return { ...(loadRecordedResult("agent-list-terminal") as object), agents };
}

/**
 * The recorded terminal agent row of `worktree ps`, with its details.
 *
 * @returns A fresh copy of the row.
 */
export function recordedPsAgentRow(): Record<string, unknown> {
  const answer = loadRecordedResult("worktree-ps-terminal") as {
    worktrees: Array<{ agents: AgentRows }>;
  };
  return answer.worktrees[0]?.agents[0] ?? {};
}

/**
 * The recorded `worktree ps` answer with other agent rows in its first worktree.
 *
 * @param agents - The rows.
 * @returns The answer.
 */
export function worktreePsAnswer(agents: AgentRows): Record<string, unknown> {
  const answer = loadRecordedResult("worktree-ps-terminal") as {
    worktrees: Array<Record<string, unknown>>;
  };
  const [first, ...rest] = answer.worktrees;
  return { ...answer, worktrees: [{ ...first, agents }, ...rest] };
}
