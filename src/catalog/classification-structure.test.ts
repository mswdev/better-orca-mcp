import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The shape of the split classification and reach tables. `classification-table.ts` is the only
 * file in `src/catalog/` that imports from `classification/` or `rpc-classification/`, and
 * `_shared/rpc-parameters/parameter-reach.ts` is the only one that imports from a child directory of
 * `_shared/rpc-parameters/`. No family file imports another family's file; family files import
 * only the row builders.
 */

const THIS_FILE = fileURLToPath(import.meta.url);
const CATALOG_DIRECTORY = dirname(THIS_FILE);
/** Static imports, re-exports and dynamic `import()` with a literal specifier. */
const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;

/** Every `.ts` file under a directory, tests included. */
function typeScriptFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const path = join(directory, item.name);
    if (item.isDirectory()) {
      return typeScriptFiles(path);
    }
    return item.name.endsWith(".ts") ? [path] : [];
  });
}

/** The files a module imports by relative path, resolved to `.ts` paths. */
function relativeImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(SPECIFIER)]
    .map((match) => match[1] ?? "")
    .filter((specifier) => specifier.startsWith("."))
    .map((specifier) => resolve(dirname(file), specifier).replace(/\.js$/, ".ts"));
}

/** A directory of family files and the one file that composes them. */
interface FamilyGroup {
  /** The directory, relative to the catalog. */
  readonly directory: string;
  /** The composing file, relative to the catalog. */
  readonly aggregator: string;
  /** True when only files in the directory's subdirectories are family files. */
  readonly isChildrenOnly: boolean;
}

/** The directories under the catalog whose files are families, with their aggregators. */
const FAMILY_GROUPS: readonly FamilyGroup[] = [
  { directory: "classification", aggregator: "classification-table.ts", isChildrenOnly: false },
  { directory: "rpc-classification", aggregator: "classification-table.ts", isChildrenOnly: false },
  {
    directory: "_shared/rpc-parameters",
    aggregator: "_shared/rpc-parameters/parameter-reach.ts",
    isChildrenOnly: true,
  },
];

/** The family group a path belongs to, or undefined when it is not a family file. */
function familyGroupOf(catalogDirectory: string, path: string): FamilyGroup | undefined {
  return FAMILY_GROUPS.find((group) => {
    const inside = relative(join(catalogDirectory, group.directory), path);
    if (inside.startsWith("..")) {
      return false;
    }
    return !group.isChildrenOnly || inside.includes(sep);
  });
}

/** True when `file` may import `target`: a family file only from its group's aggregator. */
function isAllowedImport(catalogDirectory: string, file: string, target: string): boolean {
  const group = familyGroupOf(catalogDirectory, target);
  return group === undefined || file === join(catalogDirectory, group.aggregator);
}

/**
 * `from -> to` for every import under a catalog directory that the shape forbids. This test file
 * is skipped: its fixtures spell imports inside strings.
 */
function forbiddenImports(catalogDirectory: string): string[] {
  const files = typeScriptFiles(catalogDirectory).filter((file) => file !== THIS_FILE);
  return files.flatMap((file) =>
    relativeImports(file)
      .filter((target) => !isAllowedImport(catalogDirectory, file, target))
      .map(
        (target) => `${relative(catalogDirectory, file)} -> ${relative(catalogDirectory, target)}`,
      ),
  );
}

/** Writes a small catalog directory whose files import as given, and returns its path. */
function writeFixture(files: Readonly<Record<string, string>>): string {
  const directory = mkdtempSync(join(tmpdir(), "catalog-shape-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), text);
  }
  return directory;
}

describe("the classification table's file structure", () => {
  it("has family files to check", () => {
    expect(typeScriptFiles(join(CATALOG_DIRECTORY, "classification")).length).toBeGreaterThan(1);
    for (const family of [
      "accounts",
      "automations",
      "bots",
      "connectors",
      "host-capabilities",
      "managed-servers",
      "mcp-servers",
      "notifications",
      "orca-account",
      "orcad",
      "pairing",
      "plugins",
      "skills",
      "ui",
    ]) {
      const familyDirectory = join(CATALOG_DIRECTORY, "_shared/rpc-parameters", family);
      expect(typeScriptFiles(familyDirectory)).toHaveLength(1);
    }
  });

  it("lets only the aggregator import family files, and no family file import another", () => {
    expect(forbiddenImports(CATALOG_DIRECTORY)).toEqual([]);
  });

  it("refuses a family import from another catalog file and across families", () => {
    const directory = writeFixture({
      "classification-table.ts": 'import { A } from "./classification/a/one.js";',
      "other.ts": 'import { A } from "./classification/a/one.js";',
      "classification/a/one.ts":
        'import { B } from "../b/two.js";\nimport { E } from "../../classification-row.js";',
      "classification/b/two.ts": 'import { E } from "../../classification-row.js";',
      "rpc-classification/c/three.ts":
        'import { A } from "../../classification/a/one.js";\nimport { E } from "../../classification-row.js";',
      "rpc-user.ts": 'import { C } from "./rpc-classification/c/three.js";',
    });

    const forbidden = forbiddenImports(directory);
    rmSync(directory, { recursive: true, force: true });

    expect(forbidden.sort()).toEqual([
      "classification/a/one.ts -> classification/b/two.ts",
      "other.ts -> classification/a/one.ts",
      "rpc-classification/c/three.ts -> classification/a/one.ts",
      "rpc-user.ts -> rpc-classification/c/three.ts",
    ]);
  });

  it("lets only the reach table's composition root import its child families", () => {
    const directory = writeFixture({
      "_shared/rpc-parameters/parameter-reach.ts":
        'import { B } from "./bots/reach-bots.js";\nimport { A } from "./reach-agents.js";',
      "_shared/rpc-parameters/reach-agents.ts": 'import { B } from "./bots/reach-bots.js";',
      "_shared/rpc-parameters/bots/reach-bots.ts": 'import { R } from "../reach-row.js";',
      "_shared/rpc-parameters/accounts/reach-accounts.ts":
        'import { B } from "../bots/reach-bots.js";\nimport { R } from "../reach-row.js";',
    });

    const forbidden = forbiddenImports(directory);
    rmSync(directory, { recursive: true, force: true });

    expect(forbidden.sort()).toEqual([
      "_shared/rpc-parameters/accounts/reach-accounts.ts -> _shared/rpc-parameters/bots/reach-bots.ts",
      "_shared/rpc-parameters/reach-agents.ts -> _shared/rpc-parameters/bots/reach-bots.ts",
    ]);
  });

  it("reads static, re-export and dynamic import specifiers", () => {
    const text = 'import a from "./a.js";\nexport { b } from "./b.js";\nawait import("./c.js");';

    const specifiers = [...text.matchAll(SPECIFIER)].map((match) => match[1]);

    expect(specifiers).toEqual(["./a.js", "./b.js", "./c.js"]);
  });
});
