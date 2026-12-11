/**
 * The QuickJS WebAssembly module, read from the installed package and compiled once per server.
 * Every worker instantiates the same compiled module, so a script does not pay for compiling it.
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { WASM } from "../wasm-api.js";

/** The package path of the release build's WebAssembly file. */
const QUICKJS_WASM_SPECIFIER = "@jitl/quickjs-wasmfile-release-sync/wasm";

/** Gives the compiled QuickJS module. */
export type WasmModuleLoader = () => Promise<WebAssembly.Module>;

/**
 * Reads and compiles the QuickJS WebAssembly file from the installed package. The file is not
 * bundled: it stays in `node_modules`, beside the package's JavaScript.
 *
 * @returns The compiled module.
 * @throws When the package is missing or the file does not compile.
 */
export async function compileQuickJSModule(): Promise<WebAssembly.Module> {
  const path = createRequire(import.meta.url).resolve(QUICKJS_WASM_SPECIFIER);
  return WASM.compile(await readFile(path));
}

/**
 * Wraps a loader so it runs once and its module is shared. A failure is not kept: the next call
 * tries again.
 *
 * @param load - The loader.
 * @returns The caching loader.
 */
export function cacheOnSuccess(load: WasmModuleLoader): WasmModuleLoader {
  let pending: Promise<WebAssembly.Module> | undefined;
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
}

/** The server's loader: {@link compileQuickJSModule}, once. */
export const loadQuickJSModule: WasmModuleLoader = cacheOnSuccess(compileQuickJSModule);
