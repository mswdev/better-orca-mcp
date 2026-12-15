import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findRuntimeClientConstructions,
  findRuntimeClientImporters,
  MODULE_SCOPE,
  type OrcaSourceFile,
  readOrcaCliSources,
} from "./runtime-client-scan.js";

const FILE = "src/cli/workspaces/example.ts";

/** One source file at {@link FILE}. */
function source(text: string, file = FILE): OrcaSourceFile {
  return { file, text };
}

/** The scope and call of every construction in one file's text. */
function constructionsIn(text: string) {
  return findRuntimeClientConstructions([source(text)]).map(({ scope, call }) => ({ scope, call }));
}

describe("findRuntimeClientConstructions", () => {
  it("finds each form of construction and ignores the client's errors", () => {
    const text = [
      "function direct() {",
      "  return new RuntimeClient(path, undefined, null, id)",
      "}",
      "async function loaded() {",
      "  const RuntimeClientClass = await loadRuntimeClientClass()",
      "  const a = new RuntimeClientClass(undefined, undefined, null, null)",
      "  const b = new (await loadRuntimeClientClass())(undefined, 10_000)",
      "  const c = new (await import('./runtime/client.js')).RuntimeClient()",
      "  throw new RuntimeClientError('invalid_argument', 'no (client) here')",
      "}",
    ].join("\n");

    expect(constructionsIn(text)).toEqual([
      { scope: "direct", call: "new RuntimeClient(path, undefined, null, id)" },
      { scope: "loaded", call: "new RuntimeClientClass(undefined, undefined, null, null)" },
      { scope: "loaded", call: "new (await loadRuntimeClientClass())(undefined, 10_000)" },
      { scope: "loaded", call: "new (await import('./runtime/client.js')).RuntimeClient()" },
    ]);
  });

  it("collapses arguments a formatter splits over lines", () => {
    const text = [
      "export function multiLine() {",
      "  client ??= new RuntimeClientClass(",
      "    undefined,",
      "    remoteEnvironment,",
      "    resolve(')'),",
      "  )",
      "}",
    ].join("\n");

    expect(constructionsIn(text)).toEqual([
      {
        scope: "multiLine",
        call: "new RuntimeClientClass(undefined, remoteEnvironment, resolve(')'))",
      },
    ]);
  });

  it("names the nearest named scope, passing over a multi-line signature's end", () => {
    const text = [
      "export async function outer<",
      "  T extends object",
      ">(",
      "  client: RuntimeClient",
      "): Promise<void> {",
      "  try {",
      "    await run(async (token) =>",
      "      trade(new RuntimeClient(a, b, null, null), token)",
      "    )",
      "  } catch {}",
      "  const listTargets = async (): Promise<string[]> =>",
      "    list(new RuntimeClient(a, b, null, null))",
      "  await resolve({",
      "    verify: async () =>",
      "      new RuntimeClient(a, b, null, null),",
      "    'terminal switch': async ({ flags }) => {",
      "      return new RuntimeClient(a, b, null, null)",
      "    },",
      "  })",
      "  return {",
      "    get client() {",
      "      return new RuntimeClient(a, b, null, null)",
      "    },",
      "  }",
      "}",
    ].join("\n");

    expect(constructionsIn(text).map((construction) => construction.scope)).toEqual([
      "outer",
      "listTargets",
      "verify",
      "terminal switch",
      "client",
    ]);
  });

  it("names the module when no named scope holds the construction", () => {
    const text = "export const shared = new RuntimeClient(undefined, undefined, null, null)\n";

    expect(constructionsIn(text)).toEqual([
      { scope: MODULE_SCOPE, call: "new RuntimeClient(undefined, undefined, null, null)" },
    ]);
  });

  it("passes over a control statement and finds the function around it", () => {
    const text = [
      "function guarded() {",
      "  if (remote) {",
      "    return new RuntimeClient(a, b, null, null)",
      "  }",
      "}",
    ].join("\n");

    expect(constructionsIn(text).map((construction) => construction.scope)).toEqual(["guarded"]);
  });

  it("keeps a construction whose arguments never close, so a cut file is still reviewed", () => {
    expect(constructionsIn("function cut() {\n  new RuntimeClient(a, 'b")).toEqual([
      { scope: "cut", call: "new RuntimeClient(a, 'b" },
    ]);
  });

  it("ignores a new expression with no arguments or no callee", () => {
    expect(constructionsIn("const a = new RuntimeClient\nconst b = new [1]\n")).toEqual([]);
  });
});

describe("findRuntimeClientImporters", () => {
  it.each([
    ["a named import", "import { RuntimeClient } from '../runtime/client'"],
    ["a renamed import", "import { other, RuntimeClient as Client } from '../runtime/client.js'"],
    ["a namespace import", "import * as clients from '../runtime/client'"],
    ["a default import", "import client from '../runtime/client'"],
    ["a dynamic import", "const loaded = await import('../runtime/client.js')"],
    ["a subclass", "class Wrapped extends RuntimeClient {}"],
  ])("counts %s", (_label, text) => {
    expect(findRuntimeClientImporters([source(text)])).toEqual([FILE]);
  });

  it.each([
    ["a type-only import", "import type { RuntimeClient } from '../runtime/client'"],
    ["a type-only binding", "import { type RuntimeClient, other } from '../runtime/client'"],
    ["another module's client", "import { RuntimeClient } from '../other/client'"],
    ["a package", "import { RuntimeClient } from 'runtime/client'"],
    ["an error class only", "import { RuntimeClientError } from '../runtime/client'"],
  ])("does not count %s", (_label, text) => {
    expect(findRuntimeClientImporters([source(text)])).toEqual([]);
  });

  it("resolves a specifier from the importing file's own directory", () => {
    const inRuntime = source("import { RuntimeClient } from './client'", "src/cli/runtime/x.ts");

    expect(findRuntimeClientImporters([inRuntime])).toEqual(["src/cli/runtime/x.ts"]);
  });
});

describe("readOrcaCliSources", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reads every non-test TypeScript file under src/cli, sorted, with repository paths", () => {
    const checkout = mkdtempSync(join(tmpdir(), "runtime-client-scan-"));
    directories.push(checkout);
    mkdirSync(join(checkout, "src", "cli", "runtime"), { recursive: true });
    writeFileSync(join(checkout, "src", "cli", "runtime", "client.ts"), "export class A {}\n");
    writeFileSync(join(checkout, "src", "cli", "cli-main.ts"), "main()\n");
    writeFileSync(join(checkout, "src", "cli", "cli-main.test.ts"), "test()\n");
    writeFileSync(join(checkout, "src", "cli", "notes.md"), "# notes\n");

    const files = readOrcaCliSources(checkout);

    expect(files).toEqual([
      { file: "src/cli/cli-main.ts", text: "main()\n" },
      { file: "src/cli/runtime/client.ts", text: "export class A {}\n" },
    ]);
  });
});
