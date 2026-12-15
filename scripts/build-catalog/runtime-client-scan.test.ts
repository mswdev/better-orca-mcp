import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findLocalTransportCalls,
  findLocalTransportImporters,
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

describe("findLocalTransportCalls", () => {
  it("finds each local transport function, called directly or as a member, with type arguments", () => {
    const text = [
      "async function wake(userDataPath) {",
      "  const metadata = readMetadata(userDataPath)",
      "  await sendRequest<RuntimeStatus>(metadata, 'status.get', undefined, 1000)",
      "}",
      "function preflight(deps) {",
      "  return deps.tryReadMetadata(path)",
      "}",
      "function dial(endpoint) {",
      "  return createConnection (",
      "    endpoint",
      "  )",
      "}",
    ].join("\n");

    const calls = findLocalTransportCalls([source(text)]);

    expect(calls.map(({ scope, call }) => ({ scope, call }))).toEqual([
      { scope: "wake", call: "readMetadata(userDataPath)" },
      {
        scope: "wake",
        call: "sendRequest<RuntimeStatus>(metadata, 'status.get', undefined, 1000)",
      },
      { scope: "preflight", call: "deps.tryReadMetadata(path)" },
      { scope: "dial", call: "createConnection (endpoint)" },
    ]);
  });

  it("passes over the functions' own definitions and names that only contain them", () => {
    const text = [
      "export async function sendRequest<TResult>(metadata) {}",
      "export function readMetadata(userDataPath: string) {}",
      "function mySendRequest(x) {}",
      "const value = notsendRequest(x)",
      "const reference = sendRequest",
    ].join("\n");

    expect(findLocalTransportCalls([source(text)])).toEqual([]);
  });
});

describe("findLocalTransportImporters", () => {
  it("finds named, whole and dynamic imports of the transport's modules, and Node's net", () => {
    const named = source(
      "import { sendRequest } from '../connection/transport'\n",
      "src/cli/runtime/a/a.ts",
    );
    const renamed = source(
      "import { tryReadMetadata as read } from './profile/metadata.js'\n",
      "src/cli/runtime/b.ts",
    );
    const whole = source(
      "import * as transport from './transport'\n",
      "src/cli/runtime/connection/c.ts",
    );
    const dynamic = source(
      "await import('../runtime/profile/metadata.js')\n",
      "src/cli/hosts/d.ts",
    );
    const net = source("import { connect } from 'net'\n", "src/cli/e.ts");

    const importers = findLocalTransportImporters([named, renamed, whole, dynamic, net]);

    expect(importers).toEqual([
      "src/cli/runtime/a/a.ts",
      "src/cli/runtime/b.ts",
      "src/cli/runtime/connection/c.ts",
      "src/cli/hosts/d.ts",
      "src/cli/e.ts",
    ]);
  });

  it("passes over type imports, other bindings and other modules", () => {
    const typeOnly = source(
      "import type { sendRequest } from '../connection/transport'\n",
      "src/cli/runtime/a/a.ts",
    );
    const otherBinding = source(
      "import { type RuntimeMetadata, findTransport } from './profile/metadata'\n",
      "src/cli/runtime/b.ts",
    );
    const otherModule = source(
      "import { sendRequest } from './elsewhere'\n",
      "src/cli/runtime/c.ts",
    );
    const otherPackage = source(
      "import { sendRequest } from 'transport'\n",
      "src/cli/runtime/d.ts",
    );

    const importers = findLocalTransportImporters([
      typeOnly,
      otherBinding,
      otherModule,
      otherPackage,
    ]);

    expect(importers).toEqual([]);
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
