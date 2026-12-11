/**
 * Every name on a script's global object. The worker checks the global object against this list
 * after its setup and before the script runs, and refuses to run anything when a name is missing
 * or extra, so an engine upgrade that adds a global fails closed instead of handing it out.
 */

/**
 * What QuickJS's default intrinsics define (quickjs-emscripten 0.32.0, QuickJS 2025-09-13): the
 * ECMAScript standard library and nothing of the host. There is no `require`, `process`, `fetch`,
 * `setTimeout`, `WebAssembly`, `Atomics` or module loader. Two entries reach outside the engine,
 * kept on purpose:
 * - `Date` reads the host clock and the host's UTC offset. Scripts compare the timestamps in
 *   Orca's answers ("idle for an hour"); the clock tells a script nothing a host call's own timing
 *   would not, and with no timers it cannot wait on it. The offset is the time zone the server
 *   runs in, which Orca's own timestamps often carry already.
 * - `Math.random` is seeded by QuickJS from the clock: entropy, not a capability.
 * `eval` and `Function` stay: they compile code in the same engine, which the script already is.
 * `SharedArrayBuffer` is QuickJS's own, in the engine's memory; with no `Atomics`, no workers and
 * no way to post a message there is nothing to share it with. `WeakRef` and
 * `FinalizationRegistry` observe only the engine's own garbage collector.
 */
export const ECMASCRIPT_GLOBALS = [
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Date",
  "Error",
  "EvalError",
  "FinalizationRegistry",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Function",
  "Infinity",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "InternalError",
  "Iterator",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Set",
  "SharedArrayBuffer",
  "String",
  "Symbol",
  "Symbol(Symbol.toStringTag)",
  "SyntaxError",
  "TypeError",
  "URIError",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakRef",
  "WeakSet",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "escape",
  "eval",
  "globalThis",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "undefined",
  "unescape",
] as const;

/**
 * What the sandbox adds: `orca` with the four host functions, and `console` with `log` only, whose
 * lines are captured into the run's output. Both objects are frozen, and both names are read-only
 * and not configurable. QuickJS 2025-09-13 still lets `Object.defineProperty` redefine a name on
 * the global object; that changes only the script's own name for the object, never the raw host
 * functions, which live in the prelude's closure.
 */
export const SANDBOX_ADDED_GLOBALS = ["console", "orca"] as const;

/** Every own key of a script's global object; a symbol as `String(symbol)` writes it. */
export const SANDBOX_GLOBALS: readonly string[] = [
  ...ECMASCRIPT_GLOBALS,
  ...SANDBOX_ADDED_GLOBALS,
].sort();

/** The own keys of `orca`. */
export const ORCA_MEMBERS = ["describe", "run", "search", "targets"] as const;

/** The own keys of `console`. */
export const CONSOLE_MEMBERS = ["log"] as const;

/**
 * Whether a global object holds exactly the allowed names.
 *
 * @param names - Every own key of the global object, symbols written as `String(symbol)`.
 * @returns True when the names are exactly {@link SANDBOX_GLOBALS}.
 */
export function hasOnlyAllowedGlobals(names: readonly string[]): boolean {
  const sorted = [...names].sort();
  return (
    sorted.length === SANDBOX_GLOBALS.length &&
    sorted.every((name, index) => name === SANDBOX_GLOBALS[index])
  );
}
