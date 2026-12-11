/**
 * The QuickJS engine a worker runs one script in: the release build without asyncify, instantiated
 * from the module the server compiled, in a WebAssembly memory whose maximum is the script's memory
 * limit.
 */
import releaseSyncExports from "@jitl/quickjs-wasmfile-release-sync";
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSSyncVariant,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import { MIN_MEMORY_BYTES, WASM_PAGE_BYTES } from "../limits.js";
import { WASM } from "../wasm-api.js";

/**
 * The release build without asyncify. The package's typings describe its CommonJS build, where
 * TypeScript sees the variant one `default` deeper; Node's ESM import, which the worker uses, gives
 * the variant itself as the default export.
 */
const RELEASE_SYNC = releaseSyncExports as unknown as QuickJSSyncVariant;

/** The pages the build starts with; its memory import asks for at least this many. */
const INITIAL_PAGES = MIN_MEMORY_BYTES / WASM_PAGE_BYTES;

/**
 * Instantiates QuickJS for one script. Nothing is read from disk: the server compiled the module
 * once and passed it in. The memory cannot grow past `memoryBytes`, whatever QuickJS allocates.
 *
 * @param wasmModule - The compiled QuickJS release build.
 * @param memoryBytes - The memory limit, a whole number of pages, at least the initial memory.
 * @returns The engine, ready for one runtime.
 */
export function createSandboxQuickJS(
  wasmModule: WebAssembly.Module,
  memoryBytes: number,
): Promise<QuickJSWASMModule> {
  const wasmMemory = new WASM.Memory({
    initial: INITIAL_PAGES,
    maximum: memoryBytes / WASM_PAGE_BYTES,
  });
  return newQuickJSWASMModuleFromVariant(newVariant(RELEASE_SYNC, { wasmModule, wasmMemory }));
}
