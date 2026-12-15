import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The layer order, lowest first, and the single source of truth for it. A directory (or a file at
 * the top of `src/`) may import only from units in lower rows, or from itself. Units in the same
 * row are siblings and may not import each other. Add a row entry here when you add a directory.
 */
const LAYERS: readonly (readonly string[])[] = [
  // The pure text tests the redactor is built from (pieces of a pairing code, QR rows, row
  // breaks, narrow rows): they import nothing outside themselves, so they sit below the redactor.
  ["redaction"],
  // The shared redactor: every layer that emits text uses it, so it sits below them all.
  ["redaction.ts"],
  ["config", "logging.ts", "version.ts"],
  ["fleet"],
  ["catalog"],
  ["backend"],
  ["policy"],
  // The code-mode sandbox, and the live-event journal: siblings that never import each other.
  ["sandbox", "events"],
  ["tools", "resources", "prompts"],
  ["server.ts"],
  ["transport"],
  ["auth"],
  ["cli"],
  ["index.ts"],
  // Helpers for tests only: nothing in the product may import them.
  ["test-support"],
];

/**
 * Units that reach Orca only through the policy gate: they may import types from `backend/`,
 * never values. This is how "one policy gate on every path to a backend" is enforced.
 */
const GATED_UNITS: ReadonlySet<string> = new Set([
  "tools",
  "resources",
  "prompts",
  "sandbox",
  "events",
  "server.ts",
]);
const BACKEND_UNIT = "backend";

/** Test files may import anything (fakes, test support); only product code is checked. */
const TEST_FILE_SUFFIX = ".test.ts";

const SOURCE_ROOT = dirname(fileURLToPath(import.meta.url));

/** One import or re-export found in a source file. */
interface ImportReference {
  specifier: string;
  typeOnly: boolean;
}

/** A broken layer rule. */
interface LayerViolation {
  file: string;
  specifier: string;
  rule: "unknown_unit" | "upward" | "sideways" | "backend_value_import";
}

/** Statements whose `from` clause names a module: imports and re-exports, possibly multi-line. */
const FROM_CLAUSE = /^\s*(import|export)\s+(type\s+)?[^;]*?\bfrom\s+["']([^"']+)["']/gm;
/** `import "x";` side-effect imports. */
const SIDE_EFFECT_IMPORT = /^\s*import\s+["']([^"']+)["']/gm;
/** `import("x")` dynamic imports. */
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
const EMITTED_EXTENSION = /\.js$/;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /^\s*\/\/.*$/gm;

/**
 * Finds every module reference in a source file. Only `import type` and `export type` count as
 * type-only: `import { type A, B }` loads the module at runtime, so it counts as a value import.
 */
function extractImports(source: string): ImportReference[] {
  const code = source.replace(BLOCK_COMMENT, "").replace(LINE_COMMENT, "");
  const references: ImportReference[] = [];
  for (const match of code.matchAll(FROM_CLAUSE)) {
    references.push({ specifier: match[3], typeOnly: match[2] !== undefined });
  }
  for (const match of [...code.matchAll(SIDE_EFFECT_IMPORT), ...code.matchAll(DYNAMIC_IMPORT)]) {
    references.push({ specifier: match[1], typeOnly: false });
  }
  return references;
}

/** The unit a path under `src/` belongs to: its top directory, or the file itself at the top. */
function unitOf(sourcePath: string): string {
  return sourcePath.split("/")[0];
}

/** The row of a unit in {@link LAYERS}, or -1 when it is missing from the table. */
function rankOf(unit: string): number {
  return LAYERS.findIndex((row) => row.includes(unit));
}

/** Resolves a relative specifier against the importing file, or `undefined` if it leaves `src/`. */
function resolveInSource(importer: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  // Source imports name the emitted `.js` file; the file on disk is `.ts`.
  const resolved = posix
    .normalize(posix.join(posix.dirname(importer), specifier))
    .replace(EMITTED_EXTENSION, ".ts");
  return resolved.startsWith("../") ? undefined : resolved;
}

/** Which layer rule, if any, one import breaks. */
function ruleBroken(
  importer: string,
  target: string,
  typeOnly: boolean,
): LayerViolation["rule"] | undefined {
  const [fromUnit, toUnit] = [unitOf(importer), unitOf(target)];
  if (rankOf(fromUnit) < 0 || rankOf(toUnit) < 0) {
    return "unknown_unit";
  }
  if (toUnit === BACKEND_UNIT && GATED_UNITS.has(fromUnit) && !typeOnly) {
    return "backend_value_import";
  }
  if (fromUnit === toUnit || rankOf(toUnit) < rankOf(fromUnit)) {
    return undefined;
  }
  return rankOf(toUnit) === rankOf(fromUnit) ? "sideways" : "upward";
}

/**
 * Checks one source file against the layer rules.
 *
 * @param sourcePath - Path relative to `src/`, with `/` separators.
 * @param source - The file's text.
 * @returns Every broken rule; empty for test files.
 */
function checkFile(sourcePath: string, source: string): LayerViolation[] {
  if (sourcePath.endsWith(TEST_FILE_SUFFIX)) {
    return [];
  }
  const violations: LayerViolation[] = [];
  for (const { specifier, typeOnly } of extractImports(source)) {
    const target = resolveInSource(sourcePath, specifier);
    const rule = target === undefined ? undefined : ruleBroken(sourcePath, target, typeOnly);
    if (rule !== undefined) {
      violations.push({ file: sourcePath, specifier, rule });
    }
  }
  return violations;
}

/** Every `.ts` file under `src/`, as paths relative to `src/` with `/` separators. */
function listSourceFiles(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts"))
    .map((path) => relative(SOURCE_ROOT, join(SOURCE_ROOT, path)).split(sep).join("/"));
}

describe("layer rules in src/", () => {
  it("hold for every source file", () => {
    const violations = listSourceFiles().flatMap((path) =>
      checkFile(path, readFileSync(join(SOURCE_ROOT, path), "utf8")),
    );

    expect(violations).toEqual([]);
  });

  it("know every top-level directory and file", () => {
    const units = new Set(
      listSourceFiles()
        .filter((path) => !path.endsWith(TEST_FILE_SUFFIX))
        .map(unitOf),
    );

    expect([...units].filter((unit) => rankOf(unit) < 0)).toEqual([]);
  });
});

describe("layer checker", () => {
  it("refuses an upward import", () => {
    const source = 'import { loadEnv } from "../policy/gate.js";';

    expect(checkFile("config/env.ts", source)).toEqual([
      { file: "config/env.ts", specifier: "../policy/gate.js", rule: "upward" },
    ]);
  });

  it("refuses an upward type-only import too", () => {
    const source = 'import type { PolicyGate } from "../../policy/gate.js";';

    expect(checkFile("backend/cli/runner.ts", source)).toEqual([
      { file: "backend/cli/runner.ts", specifier: "../../policy/gate.js", rule: "upward" },
    ]);
  });

  it("refuses a sideways import between siblings", () => {
    const source = 'import { listTools } from "../tools/registry.js";';

    expect(checkFile("resources/registry.ts", source)[0]?.rule).toBe("sideways");
  });

  it("allows downward and same-unit imports", () => {
    const source = [
      'import type { Target } from "../../fleet/target.js";',
      'import { formatOperationAddress } from "../../catalog/operation.js";',
      'import { helper } from "./helper.js";',
      'import { z } from "zod";',
      'import { readFileSync } from "node:fs";',
    ].join("\n");

    expect(checkFile("policy/engine/authorize.ts", source)).toEqual([]);
  });

  it("refuses a value import of backend/ from a gated layer", () => {
    const source = 'import { OrcaBackendError } from "../../backend/errors.js";';

    expect(checkFile("tools/agents/list.ts", source)).toEqual([
      {
        file: "tools/agents/list.ts",
        specifier: "../../backend/errors.js",
        rule: "backend_value_import",
      },
    ]);
  });

  it.each(["sandbox/host.ts", "resources/targets.ts", "prompts/roundup.ts", "server.ts"])(
    "applies the backend rule to %s",
    (path) => {
      const depth = path.split("/").length - 1;
      const specifier = `${depth === 0 ? "./" : "../".repeat(depth)}backend/backend.js`;
      const source = `import { createRouter } from "${specifier}";`;

      expect(checkFile(path, source).map((violation) => violation.rule)).toEqual([
        "backend_value_import",
      ]);
    },
  );

  it("allows a type-only import of backend/ from a gated layer", () => {
    const source = 'import type { BackendResult } from "../../backend/backend.js";';

    expect(checkFile("tools/agents/list.ts", source)).toEqual([]);
  });

  it("counts an inline type specifier next to a value as a value import", () => {
    const source = 'import { type BackendResult, OrcaBackendError } from "../backend/errors.js";';

    expect(checkFile("sandbox/host.ts", source)[0]?.rule).toBe("backend_value_import");
  });

  it("checks multi-line imports, re-exports, side-effect and dynamic imports", () => {
    const source = [
      "import {",
      "  OrcaBackendError,",
      "  isOrcaBackendError,",
      '} from "../backend/errors.js";',
      'export { route } from "../backend/router.js";',
      'export type { BackendKind } from "../backend/backend.js";',
      'import "../backend/register.js";',
      'const lazy = await import("../backend/native/client.js");',
    ].join("\n");

    expect(checkFile("sandbox/host.ts", source).map((violation) => violation.specifier)).toEqual([
      "../backend/errors.js",
      "../backend/router.js",
      "../backend/register.js",
      "../backend/native/client.js",
    ]);
  });

  it("ignores imports inside comments", () => {
    const source = [
      '// import { x } from "../policy/gate.js";',
      '/* import { y } from "../transport/http.js"; */',
    ].join("\n");

    expect(checkFile("config/env.ts", source)).toEqual([]);
  });

  it("treats files at the top of src/ as units of their own", () => {
    expect(checkFile("version.ts", 'import { buildServer } from "./server.js";')[0]?.rule).toBe(
      "upward",
    );
    expect(checkFile("index.ts", 'import { SERVER_VERSION } from "./version.js";')).toEqual([]);
  });

  it("refuses a product import of test support", () => {
    const source = 'import { runOrcaCli } from "../test-support/orca-cli.js";';

    expect(checkFile("cli/doctor.ts", source)[0]?.rule).toBe("upward");
  });

  it("refuses imports from or to a unit missing from the table", () => {
    expect(checkFile("widgets/thing.ts", 'import { x } from "../config/env.js";')[0]?.rule).toBe(
      "unknown_unit",
    );
    expect(checkFile("tools/x.ts", 'import { y } from "../widgets/thing.js";')[0]?.rule).toBe(
      "unknown_unit",
    );
  });

  it("exempts test files", () => {
    const source = 'import { OrcaBackendError } from "../../backend/errors.js";';

    expect(checkFile("tools/agents/list.test.ts", source)).toEqual([]);
  });
});
