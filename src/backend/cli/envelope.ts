/**
 * Reads what the Orca CLI prints with `--json`. Three shapes reach stdout:
 *
 * - The standard envelope: `{ id, ok, result, _meta: { runtimeId } }` on success and
 *   `{ id, ok: false, error: { code, message, data? }, _meta }` on failure (`printResult` in
 *   `src/cli/output/command-result-output.ts`, `reportCliError` in `src/cli/output/cli-error.ts`).
 * - The reduced `orchestration` form without `--full`: `{ ok, result }`, and on failure either
 *   `{ ok: false, error }` or `{ ok: false, result }` with an `error: <code>: <message>` line on
 *   stderr (`src/cli/orchestration/agent-view.ts`). The backend always passes `--full`, but parses
 *   these defensively.
 *
 * The envelope's `ok` decides success, never the exit code: some commands exit non-zero with
 * `ok: true` (`agent wait` timing out exits 2, `terminal send` not accepted exits 1) and the result
 * says what happened (`src/cli/output/cli-exit-code.ts`).
 */

/** A successful call. */
export interface CliSuccess {
  readonly kind: "success";
  /** The envelope's `result`, or `null` when it has none. */
  readonly result: unknown;
  /** The answering runtime's id, when the envelope names a real one. */
  readonly runtimeId?: string;
}

/** A call Orca answered with `ok: false`. */
export interface CliFailure {
  readonly kind: "failure";
  /** Orca's error code, when it gave one. */
  readonly code?: string;
  /** Orca's error message, unredacted. */
  readonly message?: string;
  /** Orca's error `data` (or the reduced form's `result`), unredacted. */
  readonly data?: unknown;
}

/** Output that is not an envelope at all. */
export interface CliMalformedOutput {
  readonly kind: "malformed";
}

/** Everything {@link parseCliEnvelope} can return. */
export type CliEnvelope = CliSuccess | CliFailure | CliMalformedOutput;

/** What one CLI run printed. */
export interface CliOutput {
  readonly stdout: string;
  readonly stderr: string;
}

/** `_meta.runtimeId` values that name no runtime: CLI-side results and an offline local status. */
const PLACEHOLDER_RUNTIME_IDS: ReadonlySet<string> = new Set(["local", "none"]);
/** The stderr line the reduced orchestration form writes on failure. */
const STDERR_ERROR_LINE = /^error: ([a-z][a-z0-9_]*): /m;
const MALFORMED: CliMalformedOutput = { kind: "malformed" };

/**
 * Parses one CLI run's output.
 *
 * @param output - The run's stdout and stderr.
 * @returns A success, a failure, or `malformed` when stdout holds no envelope.
 * @example parseCliEnvelope({ stdout: '{"ok":true,"result":{}}', stderr: "" }) // { kind: "success", result: {} }
 */
export function parseCliEnvelope(output: CliOutput): CliEnvelope {
  const parsed = parseJson(output.stdout);
  if (!isRecord(parsed) || typeof parsed.ok !== "boolean") {
    return MALFORMED;
  }
  if (!parsed.ok) {
    return failureOf(parsed, output.stderr);
  }
  const runtimeId = runtimeIdOf(parsed);
  return {
    kind: "success",
    result: parsed.result ?? null,
    ...(runtimeId === undefined ? {} : { runtimeId }),
  };
}

/** Builds a failure from either envelope form, taking the code from stderr if stdout has none. */
function failureOf(envelope: Record<string, unknown>, stderr: string): CliFailure {
  const error = envelope.error;
  if (isRecord(error) && typeof error.code === "string") {
    return {
      kind: "failure",
      code: error.code,
      ...(typeof error.message === "string" ? { message: error.message } : {}),
      ...(error.data === undefined ? {} : { data: error.data }),
    };
  }
  const code = STDERR_ERROR_LINE.exec(stderr)?.[1];
  return {
    kind: "failure",
    ...(code === undefined ? {} : { code }),
    ...(envelope.result === undefined ? {} : { data: envelope.result }),
  };
}

/** The envelope's runtime id, unless it is missing or a placeholder. */
function runtimeIdOf(envelope: Record<string, unknown>): string | undefined {
  const meta = envelope._meta;
  const runtimeId = isRecord(meta) ? meta.runtimeId : undefined;
  if (typeof runtimeId !== "string" || PLACEHOLDER_RUNTIME_IDS.has(runtimeId)) {
    return undefined;
  }
  return runtimeId;
}

/** Parses JSON, returning `undefined` for anything that is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** True for a plain JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
