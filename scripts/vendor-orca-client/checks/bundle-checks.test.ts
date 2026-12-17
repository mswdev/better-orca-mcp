import { readFileSync } from "node:fs";
import type { Metafile } from "esbuild";
import { describe, expect, it } from "vitest";
import { substituteImportCount, WS_SUBSTITUTE } from "../client-bundle.js";
import {
  BUNDLE_BUDGET_BYTES,
  checkBundle,
  electronImports,
  environmentReads,
  localPaths,
  mainProcessInputs,
  oversize,
  unexpectedExternals,
  unsubstitutedWs,
} from "./bundle-checks.js";

/** One import of the declared `ws` substitute, as the generator writes it. */
const SUBSTITUTE_IMPORT = `import WebSocket from "${WS_SUBSTITUTE.specifier}";`;

const LOCATION = { checkout: "/path/to/orca-checkout", repositoryRoot: "/path/to/repository" };

/** The committed bundle, generated at the pinned commit: the one clean bundle with every pinned site. */
const REAL_BUNDLE = new URL("../../../src/backend/native/vendored/orca-client.js", import.meta.url);

/** A metafile with the given inputs (each with its imports) and output imports. */
function metafile(
  inputs: Record<string, string[]>,
  outputImports: { path: string; external: boolean }[] = [],
): Metafile {
  const metafileInputs = Object.fromEntries(
    Object.entries(inputs).map(([name, imports]) => [
      name,
      { bytes: 1, imports: imports.map((path) => ({ path, kind: "import-statement" })) },
    ]),
  );
  const output = { bytes: 1, inputs: {}, imports: outputImports, exports: [] };
  return { inputs: metafileInputs, outputs: { "out.js": output } } as unknown as Metafile;
}

describe("mainProcessInputs", () => {
  it("allows the two daemon path helpers and refuses any other main-process input", () => {
    const built = metafile({
      "src/main/daemon/endpoint/publication/daemon-socket-endpoint-path.ts": [],
      "src/main/daemon/endpoint/publication/daemon-private-file-modes.ts": [],
      "src/main/runtime/rpc/server.ts": [],
      "src/shared/remote-runtime/client.ts": [],
    });

    expect(mainProcessInputs(built)).toEqual([
      "input from Orca's main process: src/main/runtime/rpc/server.ts",
    ]);
  });
});

describe("electronImports", () => {
  it("finds electron among the inputs' imports and in the output text", () => {
    const built = metafile({ "src/shared/a.ts": ["electron", "@electron/remote", "node:fs"] });

    const problems = electronImports({ code: 'const e = require("electron");', metafile: built });

    expect(problems).toEqual([
      "electron import: electron",
      "electron import: @electron/remote",
      "electron import in the output",
    ]);
  });

  it("passes a bundle without electron", () => {
    expect(
      electronImports({ code: "const fs = 1;", metafile: metafile({ "src/a.ts": ["node:fs"] }) }),
    ).toEqual([]);
  });
});

describe("unexpectedExternals", () => {
  it("allows Node modules and the locked packages, and refuses anything else", () => {
    const built = metafile({}, [
      { path: "node:fs", external: true },
      { path: "crypto", external: true },
      { path: "ws", external: true },
      { path: "zod/v4", external: true },
      { path: "tweetnacl", external: true },
      { path: "left-pad", external: true },
      { path: "@scope/thing/sub", external: true },
      { path: WS_SUBSTITUTE.specifier, external: true },
      { path: "../socket/other.js", external: true },
      { path: "./bundled.js", external: false },
    ]);

    expect(unexpectedExternals(built)).toEqual([
      "unexpected external: left-pad",
      "unexpected external: @scope/thing/sub",
      "unexpected external: ../socket/other.js",
    ]);
  });
});

describe("unsubstitutedWs", () => {
  it("passes an output that imports ws only through the substitute", () => {
    const code = `${SUBSTITUTE_IMPORT}\n${SUBSTITUTE_IMPORT.replace("WebSocket", "WebSocket2")}`;

    expect(substituteImportCount(code)).toBe(2);
    expect(unsubstitutedWs(code)).toEqual([]);
  });

  it("refuses any import of ws itself, as an import, a require or a dynamic import", () => {
    const code = [
      SUBSTITUTE_IMPORT,
      'import WebSocket2 from "ws";',
      'const receiver = require("ws/lib/receiver.js");',
      'const later = import("ws");',
    ].join("\n");

    expect(unsubstitutedWs(code)).toEqual([
      'ws imported without the substitute: from "ws"',
      'ws imported without the substitute: require("ws/lib/receiver.js"',
      'ws imported without the substitute: import("ws"',
    ]);
  });

  it("refuses an output that imports the substitute nowhere", () => {
    expect(unsubstitutedWs("const nothing = 1;")).toEqual([
      `no import of the ws substitute ${WS_SUBSTITUTE.specifier}`,
    ]);
  });
});

describe("localPaths", () => {
  it("finds quoted absolute paths, home paths and the build's own paths", () => {
    const code = [
      'const a = "/etc/orca.conf";',
      'const b = "C:\\\\tools\\\\orca";',
      "// see /home/someone/notes",
      `const c = "${LOCATION.checkout}/src/x.ts";`,
    ].join("\n");

    const problems = localPaths(code, LOCATION);

    expect(problems).toEqual(
      expect.arrayContaining([
        "local or absolute path in the output: /etc/orca.conf",
        "local or absolute path in the output: /home/someone",
        `local or absolute path in the output: ${LOCATION.checkout}`,
      ]),
    );
  });

  it("allows Orca's daemon socket prefix and relative text", () => {
    const code = 'const dir = "/tmp/.orca-daemon-"; const rel = "./file.js";';

    expect(localPaths(code, LOCATION)).toEqual([]);
  });
});

describe("environmentReads", () => {
  it("allows the listed variables and refuses others and whole-object use", () => {
    const code = [
      "process.env.CODEX_SANDBOX",
      "process.env.ORCA_DISABLE_MOBILE_COMPRESSED_FRAMES",
      "process.env.ORCA_ENVIRONMENT",
      "process?.env?.ORCA_PAIRING_CODE",
      "const all = process.env;",
    ].join("\n");

    expect(environmentReads(code)).toEqual([
      "environment read outside the allow-list: ORCA_ENVIRONMENT",
      "environment read outside the allow-list: ORCA_PAIRING_CODE",
      "environment read outside the allow-list: process.env",
    ]);
  });
});

describe("oversize", () => {
  it("refuses a bundle over the budget", () => {
    expect(oversize("x".repeat(BUNDLE_BUDGET_BYTES))).toEqual([]);
    expect(oversize("x".repeat(BUNDLE_BUDGET_BYTES + 1))).toHaveLength(1);
  });
});

/** Every problem of the bad bundle below, by the first sentence of its message, in order. */
const BAD_BUNDLE_PROBLEMS = [
  "input from Orca's main process: src/main/x.ts",
  `no import of the ws substitute ${WS_SUBSTITUTE.specifier}`,
  "substitute socket sites: found 0, pinned 2",
  "node:net connection sites: found 0, pinned 1",
  "createRequire sites: found 0, pinned 2",
  "computed load sites: found 0, pinned 1",
  "references to the global WebSocket: found 1, pinned 0",
  "references to the global globalThis: found 0, pinned 1",
  'reference to Orca\'s frame parse "definition": found 0, pinned 1',
  'reference to Orca\'s frame parse "handshake": found 0, pinned 1',
  'reference to Orca\'s frame parse "counted binding": found 0, pinned 1',
  'reference to Orca\'s frame parse "staged answer": found 0, pinned 1',
  'reference to Orca\'s frame parse "stream": found 0, pinned 1',
  "the request router's parse is not counted: 0 counted bindings",
  "parseRemoteRuntimeJsonText occurs 0 times, pinned 7",
  'JSON.parse site "pairing store": found 0, pinned 1',
  'JSON.parse site "latched hosts": found 0, pinned 1',
  'JSON.parse site "frame parse": found 0, pinned 1',
  'JSON.parse site "handshake default": found 0, pinned 2',
  'JSON.parse site "local transport": found 0, pinned 1',
  'JSON.parse site "runtime metadata": found 0, pinned 1',
  "JSON.parse occurs 0 times, pinned 7",
  "JSON, other than its parse and stringify, occurs 0 times, pinned 10",
  "one link registry: 0 found, pinned 1",
  "one link lookup: 0 found, pinned 1",
  "local or absolute path in the output: /etc/x",
  "environment read outside the allow-list: HOME",
];

describe("checkBundle", () => {
  it("passes the committed bundle and collects every problem of a bad one", () => {
    const clean = {
      code: readFileSync(REAL_BUNDLE, "utf8"),
      metafile: metafile({ "src/shared/a.ts": ["ws"] }),
    };
    const bad = {
      code: 'process.env.HOME; "/etc/x"; new WebSocket("ws://192.0.2.10");',
      metafile: metafile({ "src/main/x.ts": [] }),
    };

    const problems = checkBundle(bad, LOCATION).map((problem) => problem.split(". ")[0]);

    expect(checkBundle(clean, LOCATION)).toEqual([]);
    expect(problems).toEqual(BAD_BUNDLE_PROBLEMS);
  });
});
