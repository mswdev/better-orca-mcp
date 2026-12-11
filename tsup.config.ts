import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node24",
  clean: true,
  sourcemap: false,
  dts: false,
  banner: { js: "#!/usr/bin/env node" },
  // Keep the `node:` prefix: `node:sqlite` (the OAuth store) exists only under that name, and
  // tsup would otherwise turn it into an import of a package called `sqlite`.
  removeNodeProtocol: false,
});
