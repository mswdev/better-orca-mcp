/**
 * The global WebAssembly API, as far as the sandbox uses it. Node 24 provides it; the ES2022
 * library this project compiles against declares only the `WebAssembly.Module` type, so the rest
 * is described here.
 */

/** A WebAssembly linear memory. */
export interface WasmMemory {
  readonly buffer: ArrayBuffer;
}

/** The sizes of a new memory, in pages of 64 KiB. */
export interface WasmMemoryDescriptor {
  readonly initial: number;
  /** The memory never grows past this. */
  readonly maximum: number;
}

/** The members of the global `WebAssembly` object the sandbox uses. */
export interface WasmApi {
  readonly Module: abstract new (bytes: Uint8Array) => WebAssembly.Module;
  readonly Memory: new (descriptor: WasmMemoryDescriptor) => WasmMemory;
  compile(bytes: Uint8Array): Promise<WebAssembly.Module>;
}

/** Node's global `WebAssembly` object. */
export const WASM: WasmApi = (globalThis as unknown as { WebAssembly: WasmApi }).WebAssembly;
