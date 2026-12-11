/**
 * Reading out of the engine. The worker reads only strings that the engine's own JSON or the
 * prelude made, and only after checking their type and length, so no getter, proxy or `toString`
 * of the script runs while the worker reads, and a huge string is refused before it is copied.
 */
import type { QuickJSContext, QuickJSHandle } from "quickjs-emscripten-core";
import type { CallProblem } from "../protocol.js";

/** A string read from the engine, or why not. */
export type GuestStringRead = { readonly text: string } | { readonly problem: CallProblem };

/** The description QuickJS gives an allocation that the memory limit refused. */
const OUT_OF_MEMORY_DESCRIPTION = "InternalError: out of memory";
/** How QuickJS's own stack check ends every description it writes. */
const STACK_OVERFLOW_SUFFIX = "stack overflow";

/**
 * Reads a string value, bounded.
 *
 * @param vm - The script's context.
 * @param handle - The value; anything but a string is refused.
 * @param maxLength - The most UTF-16 code units to copy.
 * @returns The text, `not_data` for a value that is not a string, or `too_large`.
 */
export function readGuestString(
  vm: QuickJSContext,
  handle: QuickJSHandle | undefined,
  maxLength: number,
): GuestStringRead {
  if (handle === undefined || vm.typeof(handle) !== "string") {
    return { problem: "not_data" };
  }
  if (stringLength(vm, handle) > maxLength) {
    return { problem: "too_large" };
  }
  return { text: vm.getString(handle) };
}

/**
 * The length of a string primitive, in UTF-16 code units. QuickJS answers `length` on a string
 * primitive from the string itself, before any prototype, so reading it runs no script code even
 * when the script has changed `String.prototype`. (`getLength` gives `undefined` for a string in
 * quickjs-emscripten 0.32.0.)
 */
function stringLength(vm: QuickJSContext, handle: QuickJSHandle): number {
  const length = vm.getProp(handle, "length");
  const value = vm.getNumber(length);
  length.dispose();
  return value;
}

/**
 * The engine limit an error description reports, if any. A script can throw an error with the
 * same words; that only mislabels its own failure.
 *
 * @param description - `name: message`, as the prelude describes an error.
 * @returns `memory`, `stack` or `undefined`.
 */
export function limitInDescription(description: string): "memory" | "stack" | undefined {
  if (description === OUT_OF_MEMORY_DESCRIPTION) {
    return "memory";
  }
  return description.endsWith(STACK_OVERFLOW_SUFFIX) ? "stack" : undefined;
}

/**
 * What broke when a call into the engine threw on the host side. A `RangeError` is the worker
 * thread's own V8 stack running out under QuickJS's frames; anything else (an engine abort, a
 * WebAssembly trap) is the engine.
 *
 * @param error - What the call threw.
 * @returns The cause.
 */
export function crashCause(error: unknown): "stack" | "engine" {
  return error instanceof RangeError ? "stack" : "engine";
}
