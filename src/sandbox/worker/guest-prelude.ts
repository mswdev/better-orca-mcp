/**
 * The prelude: fixed JavaScript that runs in the engine before the script, while nothing of the
 * script exists yet. It captures the intrinsics it needs (`JSON.stringify`, `Object.freeze`, the
 * async function constructor and so on), defines the frozen `orca` and `console` globals over two
 * raw host functions, and hands the worker a few helpers. The script can never reach the raw host
 * functions or the helpers: they live only in the prelude's closure and in the worker's handles.
 *
 * The prelude is a convenience, not a boundary. The script can change the prototypes its values
 * use, so whatever a helper returns is read as a string, checked and bounded by the worker, and
 * checked again by the server.
 */
import type { QuickJSContext, QuickJSHandle, VmCallResult } from "quickjs-emscripten-core";
import { MAX_ERROR_DESCRIPTION_LENGTH } from "../protocol.js";
import { readGuestString } from "./guest-strings.js";

/** The name QuickJS shows for the prelude's own frames. */
const PRELUDE_FILE_NAME = "sandbox-prelude.js";

/** The most UTF-16 code units of the global name list (about 70 short names). */
const MAX_GLOBAL_NAMES_LENGTH = 4_096;

/**
 * The prelude, a function of the two raw host functions and the longest console line. `orca.*`
 * passes its arguments to `rawCall` as one JSON array (or `undefined` when they are not JSON
 * data); `console.log` passes one line of text to `rawLog`. Errors it builds for refused or failed
 * calls are plain `Error`s with `name` "OrcaError", a `code`, a `message` in the server's words,
 * the target's own explanation as a frozen `untrusted: { message }` when it gave one, and no stack.
 */
const PRELUDE_SOURCE = `(function (rawCall, rawLog, maxLineLength) {
  "use strict";
  const global = globalThis;
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const apply = Reflect.apply;
  const ownKeys = Reflect.ownKeys;
  const defineProperty = Object.defineProperty;
  const freeze = Object.freeze;
  const map = Array.prototype.map;
  const join = Array.prototype.join;
  const slice = String.prototype.slice;
  const toText = String;
  const ErrorType = Error;
  const AsyncFunction = (async function () {}).constructor;
  function cut(text, length) {
    return text.length > length ? apply(slice, text, [0, length]) : text;
  }
  function encode(value) {
    try {
      return stringify(value);
    } catch (error) {
      return undefined;
    }
  }
  function show(value) {
    if (typeof value === "string") {
      return value;
    }
    const text = encode(value);
    if (typeof text === "string") {
      return text;
    }
    try {
      return toText(value);
    } catch (error) {
      return "[a value that cannot be shown]";
    }
  }
  function describe(error) {
    try {
      if (error === null || (typeof error !== "object" && typeof error !== "function")) {
        return cut("Error: " + toText(error), ${MAX_ERROR_DESCRIPTION_LENGTH});
      }
      const name = error.name;
      const message = error.message;
      const text = (typeof name === "string" ? name : "Error") + ": " +
        (typeof message === "string" ? message : "");
      return cut(text, ${MAX_ERROR_DESCRIPTION_LENGTH});
    } catch (failure) {
      return "Error: the error could not be read";
    }
  }
  function hostFunction(name) {
    const call = (...args) => rawCall(name, encode(args));
    defineProperty(call, "name", { value: name });
    return call;
  }
  function fail(code, message, untrustedMessage) {
    const error = new ErrorType(message);
    // An empty stack: QuickJS would add the script's frames to an error thrown without one.
    defineProperty(error, "stack", { value: "", writable: true, configurable: true });
    defineProperty(error, "name", { value: "OrcaError", writable: true, configurable: true });
    defineProperty(error, "code", { value: code, writable: true, enumerable: true, configurable: true });
    if (typeof untrustedMessage === "string") {
      const untrusted = freeze({ message: untrustedMessage });
      defineProperty(error, "untrusted", { value: untrusted, writable: true, enumerable: true, configurable: true });
    }
    return error;
  }
  function log(...args) {
    rawLog(cut(apply(join, apply(map, args, [show]), [" "]), maxLineLength));
  }
  function constant(value) {
    return { value: value, writable: false, enumerable: false, configurable: false };
  }
  defineProperty(global, "orca", constant(freeze({
    targets: hostFunction("targets"),
    search: hostFunction("search"),
    describe: hostFunction("describe"),
    run: hostFunction("run"),
  })));
  defineProperty(global, "console", constant(freeze({ log: log })));
  return freeze({
    start: (source) => AsyncFunction(source)(),
    encode: encode,
    decode: (text) => parse(text),
    describe: describe,
    fail: fail,
    globalNames: () => stringify(apply(map, ownKeys(global), [(key) => toText(key)])),
  });
})`;

/** The helpers the prelude returns. */
const HELPER_NAMES = ["start", "encode", "decode", "describe", "fail", "globalNames"] as const;
type HelperName = (typeof HELPER_NAMES)[number];

/** The raw host functions the prelude closes over. */
export interface PreludeHooks {
  /** `rawCall(functionName, argumentsJson)`, returning a promise. */
  readonly rawCall: QuickJSHandle;
  /** `rawLog(line)`. */
  readonly rawLog: QuickJSHandle;
}

/** The outcome of calling a helper: a value handle, or the error it threw. */
export type HelperResult = { readonly value: QuickJSHandle } | { readonly error: QuickJSHandle };

/** The installed prelude: the worker's handles on its helpers. */
export class GuestPrelude {
  private constructor(
    private readonly vm: QuickJSContext,
    private readonly helpers: Readonly<Record<HelperName, QuickJSHandle>>,
  ) {}

  /**
   * Runs the prelude in a fresh context, before any script code.
   *
   * @param vm - The script's context, still untouched.
   * @param hooks - The raw host functions; the caller keeps and disposes its own handles.
   * @param maxLineLength - The longest console line, in UTF-16 code units.
   * @returns The prelude, or `undefined` when it did not run (the engine was stopped or out of
   *   memory already).
   */
  static install(
    vm: QuickJSContext,
    hooks: PreludeHooks,
    maxLineLength: number,
  ): GuestPrelude | undefined {
    const factory = valueOrNothing(
      vm.evalCode(PRELUDE_SOURCE, PRELUDE_FILE_NAME, { type: "global" }),
    );
    if (factory === undefined) {
      return undefined;
    }
    const limit = vm.newNumber(maxLineLength);
    const made = valueOrNothing(
      vm.callFunction(factory, vm.undefined, hooks.rawCall, hooks.rawLog, limit),
    );
    factory.dispose();
    limit.dispose();
    return made?.consume((helpers) => new GuestPrelude(vm, readHelpers(vm, helpers)));
  }

  /**
   * Compiles the script as the body of an async function, so it may `await` and `return`, and
   * calls it. The body runs until its first `await`; whatever it throws rejects its promise.
   *
   * @param script - The script.
   * @returns The script's promise, or the error compiling threw (a `SyntaxError`, or the parser
   *   out of stack or memory).
   */
  start(script: string): HelperResult {
    return this.callWithText("start", script);
  }

  /**
   * Writes a value as JSON inside the engine.
   *
   * @param value - Any value.
   * @returns A string, or `undefined` when JSON cannot hold the value; or the error, when the
   *   engine stopped the call.
   */
  encode(value: QuickJSHandle): HelperResult {
    return this.call("encode", [value]);
  }

  /**
   * Reads JSON text into a fresh engine value.
   *
   * @param text - JSON text from the server.
   * @returns The value, or the error parsing threw.
   */
  decode(text: string): HelperResult {
    return this.callWithText("decode", text);
  }

  /**
   * Describes a thrown value as `name: message`, without running anything a host could see.
   *
   * @param error - What the script threw.
   * @returns The description, or `undefined` when the engine could not run the prelude.
   */
  describe(error: QuickJSHandle): string | undefined {
    const result = this.call("describe", [error]);
    return this.readText(result, MAX_ERROR_DESCRIPTION_LENGTH);
  }

  /**
   * Builds the error a refused or failed call rejects with.
   *
   * @param code - A short code.
   * @param message - Client-safe words: the server's own.
   * @param untrustedMessage - The target's own explanation, if any, set as `untrusted.message`.
   * @returns The error, or whatever the engine threw while building it; either works as a
   *   rejection reason.
   */
  fail(code: string, message: string, untrustedMessage?: string): QuickJSHandle {
    const handles = [code, message].map((text) => this.vm.newString(text));
    if (untrustedMessage !== undefined) {
      handles.push(this.vm.newString(untrustedMessage));
    }
    const result = this.call("fail", handles);
    for (const handle of handles) {
      handle.dispose();
    }
    return "value" in result ? result.value : result.error;
  }

  /**
   * Every own key of the global object, symbols written as `String(symbol)`. Read before the
   * script runs, when nothing on the global object belongs to it yet.
   *
   * @returns The names, or `undefined` when they could not be read.
   */
  globalNames(): readonly string[] | undefined {
    const text = this.readText(this.call("globalNames", []), MAX_GLOBAL_NAMES_LENGTH);
    return text === undefined ? undefined : (JSON.parse(text) as string[]);
  }

  /** Disposes the worker's handles on the helpers. */
  dispose(): void {
    for (const handle of Object.values(this.helpers)) {
      handle.dispose();
    }
  }

  /** Calls one helper with handles the caller owns. */
  private call(name: HelperName, args: QuickJSHandle[]): HelperResult {
    const result = this.vm.callFunction(this.helpers[name], this.vm.undefined, ...args);
    return result.error === undefined ? { value: result.value } : { error: result.error };
  }

  /** Calls one helper with a string the worker makes and disposes. */
  private callWithText(name: HelperName, text: string): HelperResult {
    const handle = this.vm.newString(text);
    const result = this.call(name, [handle]);
    handle.dispose();
    return result;
  }

  /** Reads a helper's string result, bounded, and disposes it. */
  private readText(result: HelperResult, maxLength: number): string | undefined {
    if ("error" in result) {
      result.error.dispose();
      return undefined;
    }
    const read = readGuestString(this.vm, result.value, maxLength);
    result.value.dispose();
    return "text" in read ? read.text : undefined;
  }
}

/** The value of a call into the engine, or `undefined` once its error is disposed. */
function valueOrNothing(result: VmCallResult<QuickJSHandle>): QuickJSHandle | undefined {
  if (result.error !== undefined) {
    result.error.dispose();
    return undefined;
  }
  return result.value;
}

/** Takes a handle on each helper of the object the prelude returned. */
function readHelpers(
  vm: QuickJSContext,
  helpers: QuickJSHandle,
): Readonly<Record<HelperName, QuickJSHandle>> {
  // The object is the prelude's own, frozen, and holds the helpers as data properties, so
  // reading them runs no script code.
  const entries = HELPER_NAMES.map((name) => [name, vm.getProp(helpers, name)] as const);
  return Object.fromEntries(entries) as Record<HelperName, QuickJSHandle>;
}
