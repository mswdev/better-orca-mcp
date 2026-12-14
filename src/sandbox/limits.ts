/**
 * The limits every sandbox script runs under. Each default is a named constant with the reason for
 * its value. A caller may lower a limit for one engine (`resolveSandboxLimits`), never raise it.
 */

const BYTES_PER_KIBIBYTE = 1024;
const BYTES_PER_MEBIBYTE = 1024 * BYTES_PER_KIBIBYTE;

/**
 * The largest script, in UTF-8 bytes. A model writes scripts of a few kilobytes; 64 KiB leaves room
 * for a long one while keeping the tool argument, the parse and the audit small.
 */
export const MAX_SCRIPT_BYTES = 64 * BYTES_PER_KIBIBYTE;

/** The size of one WebAssembly memory page, fixed by the WebAssembly specification. */
export const WASM_PAGE_BYTES = 65_536;

/**
 * The memory the QuickJS build starts with (its `INITIAL_MEMORY`, 16 MiB in quickjs-emscripten
 * 0.32.0). The memory limit cannot be lower, because the engine would not start.
 */
export const MIN_MEMORY_BYTES = 16 * BYTES_PER_MEBIBYTE;

/**
 * The most memory one script's engine may use, in bytes: the maximum of the WebAssembly memory it
 * runs in, which nothing inside the engine can grow past. An allocation beyond it fails, and QuickJS
 * reports "out of memory". QuickJS's own heap limit is not relied on: measured on quickjs-emscripten
 * 0.32.0, strings grew far past it (an 8 MiB limit let a script fill 125 MiB), while the memory
 * maximum always held. 64 MiB holds several mebibytes of parsed Orca output with room for the
 * script's own work, and {@link MAX_CONCURRENT_SCRIPTS} scripts together stay near a quarter of a
 * gibibyte.
 */
export const MEMORY_LIMIT_BYTES = 64 * BYTES_PER_MEBIBYTE;

/**
 * The deepest QuickJS stack, in bytes: about 1,400 nested calls of a plain function, or 550 through
 * array callbacks. Measured on Node 24 under Linux with a {@link WORKER_STACK_MEBIBYTES} V8 stack,
 * deep recursion, deep JSON, nested regular expressions and deeply nested source all end with
 * QuickJS's own "stack overflow" at this size. QuickJS's frames also use the worker's V8 stack, and
 * at 512 KiB deep JSON exhausted a 4 MiB V8 stack before QuickJS noticed.
 */
export const MAX_STACK_BYTES = 256 * BYTES_PER_KIBIBYTE;

/**
 * The V8 stack of the worker thread a script runs in, in mebibytes. QuickJS's native frames live on
 * it, so it is kept 64 times {@link MAX_STACK_BYTES}: at that ratio no nesting of up to 60,000
 * levels (source, JSON, arrays, objects, functions, templates, regular expressions) reached it in
 * the measurement above, where 4 MiB did.
 */
export const WORKER_STACK_MEBIBYTES = 16;

/**
 * The V8 heap (old generation) of the worker thread, in mebibytes. It holds the engine's own
 * JavaScript and the messages in flight, each bounded by the value limits below; the script's own
 * memory is the WebAssembly memory, counted separately.
 */
export const WORKER_HEAP_MEBIBYTES = 64;

/**
 * The longest a whole script may take, in milliseconds, waits for host calls included. Hosted
 * clients commonly give a tool call a minute; 50 seconds leaves time to return the result.
 */
export const SCRIPT_WALL_TIME_MS = 50_000;

/**
 * The most host calls one script may ask for. A script that loops over every target and a few
 * operations stays well below it; a runaway loop is stopped before it floods the targets.
 */
export const MAX_HOST_CALLS = 100;

/**
 * The most host calls of one script that run at once. A script that fans out over many targets
 * with `Promise.all` gets this many at a time; the rest wait their turn, in the order asked, and
 * the wall-time limit covers the waiting. One script cannot occupy every Orca connection.
 */
export const MAX_HOST_CALLS_IN_FLIGHT = 8;

/** The largest arguments of one host call, as JSON, in bytes. Operation arguments are short. */
export const MAX_ARGUMENT_BYTES = 64 * BYTES_PER_KIBIBYTE;

/**
 * The largest value one host call may hand to the script, as JSON, in bytes. Large enough for a
 * long agent list or terminal read; parsed inside the engine, it stays well within the memory limit.
 */
export const MAX_HOST_VALUE_BYTES = BYTES_PER_MEBIBYTE;

/**
 * The deepest nesting of arrays and objects in any value that crosses the boundary, in either
 * direction. Orca's answers nest a handful of levels; the limit keeps every copy shallow.
 */
export const MAX_VALUE_DEPTH = 64;

/** The largest result a script may return, as JSON, in bytes. */
export const MAX_RESULT_BYTES = BYTES_PER_MEBIBYTE;

/**
 * The most console output kept from one script, in UTF-8 bytes over all lines. Later output is
 * dropped and the output marked truncated: output is for progress notes, the result for data.
 */
export const MAX_OUTPUT_BYTES = 64 * BYTES_PER_KIBIBYTE;

/**
 * What each line of console output costs beyond its text: its line break. Empty lines then use up
 * the output budget too, so a script cannot keep an unbounded number of them.
 */
export const OUTPUT_LINE_OVERHEAD_BYTES = 1;

/**
 * The most scripts running at once in the server. Each runs in its own worker thread with up to
 * {@link MEMORY_LIMIT_BYTES} of engine memory; a script asked for beyond this is refused as busy.
 */
export const MAX_CONCURRENT_SCRIPTS = 4;

/**
 * How long a stopped worker gets to dispose its engine and exit before it is terminated, in
 * milliseconds. Disposal takes a few milliseconds; termination is the backstop for an engine that
 * does not return.
 */
export const STOP_GRACE_MS = 1_000;

/** The limits of one engine. */
export interface SandboxLimits {
  /** Largest script, in UTF-8 bytes. */
  readonly scriptBytes: number;
  /** Most WebAssembly memory, in bytes; a multiple of {@link WASM_PAGE_BYTES}. */
  readonly memoryBytes: number;
  /** Deepest QuickJS stack, in bytes. */
  readonly stackBytes: number;
  /** Longest run, in milliseconds. */
  readonly wallTimeMs: number;
  /** Most host calls. */
  readonly hostCalls: number;
  /** Most host calls running at once; the rest wait their turn. */
  readonly hostCallsInFlight: number;
  /** Largest arguments of one host call, in bytes of JSON. */
  readonly argumentBytes: number;
  /** Largest value one host call hands to the script, in bytes of JSON. */
  readonly hostValueBytes: number;
  /** Deepest nesting of a value crossing the boundary. */
  readonly valueDepth: number;
  /** Largest script result, in bytes of JSON. */
  readonly resultBytes: number;
  /** Most console output, in UTF-8 bytes. */
  readonly outputBytes: number;
}

/** The default limits: every constant above. */
export const SANDBOX_LIMITS: SandboxLimits = {
  scriptBytes: MAX_SCRIPT_BYTES,
  memoryBytes: MEMORY_LIMIT_BYTES,
  stackBytes: MAX_STACK_BYTES,
  wallTimeMs: SCRIPT_WALL_TIME_MS,
  hostCalls: MAX_HOST_CALLS,
  hostCallsInFlight: MAX_HOST_CALLS_IN_FLIGHT,
  argumentBytes: MAX_ARGUMENT_BYTES,
  hostValueBytes: MAX_HOST_VALUE_BYTES,
  valueDepth: MAX_VALUE_DEPTH,
  resultBytes: MAX_RESULT_BYTES,
  outputBytes: MAX_OUTPUT_BYTES,
};

/** A limit that was asked to be raised, or that is not a positive whole number. */
export class SandboxLimitError extends Error {
  /**
   * @param limit - The name of the limit.
   */
  constructor(readonly limit: keyof SandboxLimits) {
    super(`The sandbox limit ${limit} must be a whole number above zero and at most its default.`);
    this.name = "SandboxLimitError";
  }
}

/**
 * The limits for one engine: the defaults, with any of them lowered.
 *
 * @param overrides - Limits to lower. The memory limit is rounded down to whole pages and never
 *   goes below {@link MIN_MEMORY_BYTES}.
 * @returns The limits.
 * @throws SandboxLimitError when an override is above its default or not a positive integer.
 * @example resolveSandboxLimits({ wallTimeMs: 1_000 }).wallTimeMs // 1000
 */
export function resolveSandboxLimits(overrides: Partial<SandboxLimits> = {}): SandboxLimits {
  const limits: { -readonly [Name in keyof SandboxLimits]: number } = { ...SANDBOX_LIMITS };
  for (const limit of Object.keys(SANDBOX_LIMITS) as (keyof SandboxLimits)[]) {
    limits[limit] = checkedLimit(limit, overrides[limit]);
  }
  const pages = Math.floor(limits.memoryBytes / WASM_PAGE_BYTES);
  limits.memoryBytes = Math.max(MIN_MEMORY_BYTES, pages * WASM_PAGE_BYTES);
  return limits;
}

/** One limit: its default when not overridden, else the override once it is checked. */
function checkedLimit(limit: keyof SandboxLimits, override: number | undefined): number {
  if (override === undefined) {
    return SANDBOX_LIMITS[limit];
  }
  if (!Number.isSafeInteger(override) || override <= 0 || override > SANDBOX_LIMITS[limit]) {
    throw new SandboxLimitError(limit);
  }
  return override;
}
