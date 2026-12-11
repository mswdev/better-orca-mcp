/**
 * The names of Orca's streaming RPC methods at the pin, read from Orca's own method registry.
 *
 * Why this is needed: a streamed reply carries `streaming: true`, but the client's envelope
 * schema (`RuntimeRpcEnvelopeSchema` in `src/shared/remote-runtime/rpc/runtime-rpc-envelope.ts`)
 * drops unknown fields, so a client cannot tell a first event from a whole result. The backend
 * reads this list from the vendored metadata instead of keeping one by hand.
 *
 * How: `src/main/runtime/rpc/methods/rpc-method-registry.ts` is bundled as CommonJS the way
 * Orca's own catalog generator bundles it (`config/scripts/plugin-authoring/rpc-catalog/
 * generate-rpc-params-catalog.mjs`), with `zod` from this repository and every other package
 * replaced by an inert stub, then loaded in a child Node process. That process runs under Node's
 * permission model with read access to the one bundle file and nothing else, an environment
 * holding only the variable Orca's generator sets, and `process.platform` fixed so every machine
 * produces the same list. Loading defines the methods; no handler runs and no socket opens.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build, type Plugin } from "esbuild";

const run = promisify(execFile);

/** The registry module, relative to the checkout. */
const REGISTRY_ENTRY = "src/main/runtime/rpc/methods/rpc-method-registry.ts";
/** Marks the loader's result line, so anything Orca prints while loading is ignored. */
const RESULT_MARKER = "VENDOR_ORCA_REGISTRY_RESULT ";
/** Ample time to load about 7,700 bundled modules. */
const LOAD_TIMEOUT_MS = 60_000;
/** Room for the loader's output. */
const LOAD_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;
/** A method name: dotted segments such as `terminal.subscribe` or `session.tabs.subscribe`. */
const METHOD_NAME = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)+$/;

/** Every package import resolves to this: any property, call or construction returns it. */
const STUB_SOURCE = `
const handler = {
  get: (target, key) => key === "__esModule" ? false : key === Symbol.toPrimitive ? () => "" : stub,
  apply: () => stub,
  construct: () => stub,
};
const stub = new Proxy(function stub() {}, handler);
module.exports = stub;
`;

/** Runs in the child: loads the registry and prints the streaming names after the marker. */
const LOADER_SOURCE = `
Object.defineProperty(process, "platform", { value: "linux" });
const { ALL_RPC_METHODS } = require(process.argv[1]);
const streaming = ALL_RPC_METHODS.filter((method) => method.stream === true).map((method) => method.name);
process.stdout.write("\\n${RESULT_MARKER}" + JSON.stringify({ total: ALL_RPC_METHODS.length, streaming }) + "\\n");
`;

/** What the registry reported. */
export interface RegistryReport {
  /** Every registered method. */
  readonly total: number;
  /** Streaming method names, sorted. */
  readonly streaming: readonly string[];
}

/**
 * Reads the streaming method names from the checkout's registry.
 *
 * @param checkout - The verified Orca checkout.
 * @param nodeModules - This repository's `node_modules`, where `zod` is found.
 * @returns The registry's method count and sorted streaming names.
 * @throws Error when the registry does not build or load, or reports no streaming method.
 */
export async function readRegistry(checkout: string, nodeModules: string): Promise<RegistryReport> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "vendor-orca-registry-")));
  try {
    const bundlePath = join(directory, "registry.cjs");
    await buildRegistry(checkout, nodeModules, bundlePath);
    return parseReport(await loadRegistry(bundlePath));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Bundles the registry to `outfile` with every package but `zod` stubbed. */
async function buildRegistry(checkout: string, nodeModules: string, outfile: string) {
  await build({
    entryPoints: [join(checkout, REGISTRY_ENTRY)],
    absWorkingDir: checkout,
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    nodePaths: [nodeModules],
    // The values Orca's catalog generator defines for a main-process build.
    define: { ORCA_SIDEBAR_INPUTS: '"main"', ORCA_LAYOUT_OWNER: '"main"' },
    logLevel: "silent",
    plugins: [stubPackages()],
  });
}

/** Replaces every bare package import except `zod` and Node's own modules with the stub. */
function stubPackages(): Plugin {
  return {
    name: "stub-packages",
    setup(builder) {
      builder.onResolve({ filter: /^[^./]/ }, (args) => {
        if (isZod(args.path) || args.path.startsWith("node:")) {
          return undefined;
        }
        if (builtinModules.includes(args.path.split("/")[0] ?? "")) {
          return { path: args.path, external: true };
        }
        return { path: args.path, namespace: "stub" };
      });
      builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: STUB_SOURCE,
        loader: "js",
      }));
    },
  };
}

/** Loads the bundle in a child process that may read only the bundle. */
async function loadRegistry(bundlePath: string): Promise<string> {
  const { stdout } = await run(
    process.execPath,
    ["--permission", `--allow-fs-read=${bundlePath}`, "-e", LOADER_SOURCE, bundlePath],
    {
      encoding: "utf8",
      timeout: LOAD_TIMEOUT_MS,
      maxBuffer: LOAD_OUTPUT_LIMIT_BYTES,
      // Orca's generator sets this before loading; nothing else from this machine is passed.
      env: { ORCA_LAYOUT_OWNER_RESOLVED: "main" },
    },
  );
  return stdout;
}

/** Reads the loader's result line and validates it. */
function parseReport(stdout: string): RegistryReport {
  const line = stdout.split("\n").find((candidate) => candidate.startsWith(RESULT_MARKER));
  if (line === undefined) {
    throw new Error("the registry loader printed no result");
  }
  const report = JSON.parse(line.slice(RESULT_MARKER.length)) as RegistryReport;
  const streaming = [...new Set(report.streaming)].sort();
  if (streaming.length === 0 || streaming.some((name) => !METHOD_NAME.test(name))) {
    throw new Error("the registry reported no streaming methods, or an invalid name");
  }
  return { total: report.total, streaming };
}

/** True for `zod` and its subpaths. */
function isZod(path: string): boolean {
  return path === "zod" || path.startsWith("zod/");
}
