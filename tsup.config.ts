import { defineConfig } from "tsup";

export default defineConfig({
  // The sandbox worker is its own entry point: each script runs in a worker thread started from
  // `dist/sandbox-worker.js`, beside `dist/index.js`.
  entry: { index: "src/index.ts", "sandbox-worker": "src/sandbox/worker/entry.ts" },
  format: ["esm"],
  // One self-contained file per entry point, so each finds the other by its own name.
  splitting: false,
  target: "node24",
  clean: true,
  sourcemap: false,
  dts: false,
  banner: { js: "#!/usr/bin/env node" },
  // Keep the `node:` prefix: `node:sqlite` (the OAuth store) exists only under that name, and
  // tsup would otherwise turn it into an import of a package called `sqlite`.
  removeNodeProtocol: false,
});
