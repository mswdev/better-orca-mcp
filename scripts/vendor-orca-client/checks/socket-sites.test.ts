import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WS_SUBSTITUTE } from "../client-bundle.js";
import {
  PINNED_GLOBAL_REFERENCES,
  PINNED_SITES,
  PINNED_TEXT,
  socketSites,
} from "./socket-sites.js";

/** The committed bundle, generated at the pinned commit. */
const REAL_BUNDLE = new URL("../../../src/backend/native/vendored/orca-client.js", import.meta.url);

/**
 * A bundle with exactly the pinned sites, written as esbuild writes one: two sockets built on
 * the substitute, one `node:net` connection, two `createRequire` calls, one load of a computed
 * name and one `globalThis`. Every bundle here is text for esbuild to read; none is ever run.
 */
const PINNED_BUNDLE = [
  "// GENERATED test bundle",
  `import WebSocket2 from "${WS_SUBSTITUTE.specifier}";`,
  `import WebSocket3 from "${WS_SUBSTITUTE.specifier}";`,
  'import { createConnection } from "node:net";',
  'import { createRequire as __orcaCreateRequire } from "node:module";',
  'import { createRequire } from "node:module";',
  "const require = __orcaCreateRequire(import.meta.url);",
  "const loader = createRequire(import.meta.url);",
  'export const addon = loader.resolve("@orca/windows-security") && loader(modulePath);',
  'export const bun = Object.getOwnPropertyDescriptor(globalThis, "Bun");',
  "export function request(url) {",
  "  const ws = new WebSocket2(url); // a new WebSocket( in a comment is not a site",
  "  return ws.readyState === WebSocket2.OPEN;",
  "}",
  "export function subscribe(url) { return new WebSocket3(url).readyState !== WebSocket3.CLOSED; }",
  "export function local(path) { return createConnection(path); }",
].join("\n");

/** Each problem up to its first sentence: the count and what was found, without the check. */
function heads(code: string): string[] {
  return socketSites(code).map((problem) => problem.split(". ")[0] ?? problem);
}

/** The pinned bundle with more code at its end. */
function withCode(...lines: string[]): string {
  return [PINNED_BUNDLE, ...lines].join("\n");
}

describe("socketSites", () => {
  it("passes the committed bundle", () => {
    const code = readFileSync(REAL_BUNDLE, "utf8");

    expect(heads(code)).toEqual([]);
  });

  it("passes a bundle that holds exactly the pinned sites", () => {
    expect(heads(PINNED_BUNDLE)).toEqual([]);
  });

  it("refuses a new WebSocket( on no imported binding: the global WebSocket", () => {
    const code = withCode('export const raw = new WebSocket("ws://orca.example.com/runtime");');

    expect(heads(code)).toEqual(["references to the global WebSocket: found 1, pinned 0"]);
  });

  it("refuses globalThis.WebSocket and a global reached by a computed name", () => {
    const code = withCode(
      'export const a = new globalThis.WebSocket("ws://192.0.2.10:6768");',
      'export const b = globalThis["Web" + "Socket"];',
    );

    expect(heads(code)).toEqual(["references to the global globalThis: found 3, pinned 1"]);
  });

  it("refuses an alias of the substitute, so renaming cannot hide a socket", () => {
    const code = withCode("const Dial = WebSocket3;", "export const c = new Dial(url);");

    expect(heads(code)).toEqual(["a use that is no counted site: WebSocket3"]);
  });

  it("does not count a local that shadows a global's name", () => {
    const code = withCode("export function f() { const WebSocket = 1; return WebSocket; }");

    expect(heads(code)).toEqual([]);
  });

  it("pins the count of sockets built on the substitute, both ways", () => {
    const added = withCode("export const d = new WebSocket2(other);");
    const removed = PINNED_BUNDLE.replace("new WebSocket3(url)", "WebSocket3.make(url)");

    expect(heads(added)).toEqual(["substitute socket sites: found 3, pinned 2"]);
    expect(heads(removed)).toEqual([
      "substitute socket sites: found 1, pinned 2",
      "a use that is no counted site: WebSocket3.make",
    ]);
  });

  it("refuses a second node:net connection, a built-in outside the pin and a literal load", () => {
    const code = withCode(
      "export const e = createConnection(443);",
      'import { get } from "node:http";',
      'import * as tls from "tls";',
      'import vm from "node:vm";',
      'import { Socket } from "node:net";',
      'export const f = require("node:https") && loader("some-package");',
    );

    expect(heads(code)).toEqual([
      "node:net connection sites: found 2, pinned 1",
      "literal load sites: found 2, pinned 0",
      "module loaded by a require: node:https",
      "module loaded by a require: some-package",
      "built-in module imported outside the pin: {get} from node:http",
      "built-in module imported outside the pin: *as tls from tls",
      "built-in module imported outside the pin: vm from node:vm",
      "built-in module imported outside the pin: {Socket} from node:net",
    ]);
  });

  it("refuses node:module imported any way but by name, and a loader not declared alone", () => {
    const namespace = withCode(
      'import * as nodeModule from "node:module";',
      'import { createRequire as make } from "module";',
      "export const s = nodeModule.createRequire(url);",
    );
    const chained = PINNED_BUNDLE.replace(
      "const loader = createRequire(import.meta.url);",
      'const loader = createRequire(import.meta.url)("ws");',
    );

    expect(heads(namespace)).toEqual([
      "a use that is no counted site: nodeModule.createRequire",
      "built-in module imported outside the pin: *as nodeModule from node:module",
      "built-in module imported outside the pin: {createRequire as make} from module",
    ]);
    expect(heads(chained)).toEqual([
      "createRequire sites: found 1, pinned 2",
      "computed load sites: found 0, pinned 1",
      "a use that is no counted site: createRequire(",
    ]);
  });

  it("refuses an upgrade listener and an Upgrade header", () => {
    const code = withCode(
      'export function g(req) { req.on("upgrade", () => undefined); }',
      'export const h = "Connection: Upgrade";',
    );

    expect(heads(code)).toEqual(["the word upgrade: found 2, pinned 0"]);
  });

  it("refuses a new createRequire, a load of a computed name, import() and code from strings", () => {
    const code = withCode(
      "const load = createRequire(import.meta.url);",
      "export const i = require(name);",
      "export const j = import(name);",
      'export const k = eval("1") + new Function("return 1")() + [].constructor;',
      'export const l = process.getBuiltinModule("node:http");',
    );

    expect(heads(code)).toEqual([
      "createRequire sites: found 3, pinned 2",
      "computed load sites: found 2, pinned 1",
      "references to the global eval: found 1, pinned 0",
      "references to the global Function: found 1, pinned 0",
      "references to the global process.getBuiltinModule: found 1, pinned 0",
      "a read of constructor: found 1, pinned 0",
      "a dynamic import(): found 1, pinned 0",
    ]);
  });

  it("refuses ws loaded by a require of any name, and a loader passed around", () => {
    const code = withCode('export const o = loader("ws");', "export const p = [loader];");

    expect(heads(code)).toEqual([
      "literal load sites: found 1, pinned 0",
      "a use that is no counted site: loader",
      "module loaded by a require: ws",
    ]);
  });

  it("does not see what the pinned load of a computed name loads", () => {
    // Named as not covered in the module's comment: the Windows security addon loads this way.
    const code = PINNED_BUNDLE.replace("loader(modulePath)", "loader(anyPath)");

    expect(heads(code)).toEqual([]);
  });

  it("sees an Upgrade header esbuild folds, not one built at run time on the pinned socket", () => {
    // The second is named as not covered in the module's comment.
    const folded = withCode('export const q = local(path).write("Up" + "grade: websocket");');
    const built = withCode('export const r = local(path).write(["Up", "grade"].join(""));');

    expect(heads(folded)).toEqual(["the word upgrade: found 1, pinned 0"]);
    expect(heads(built)).toEqual([]);
  });

  it("says what to check when a message holds the word upgrade", () => {
    const code = withCode('export const s = "Please upgrade Orca on the host.";');

    expect(socketSites(code)).toEqual([
      `the word upgrade: found 1, pinned 0. ${PINNED_TEXT["the word upgrade"].check}`,
    ]);
    expect(PINNED_TEXT["the word upgrade"].check).toBe(
      "Look at each occurrence: if none is an HTTP upgrade (an `upgrade` listener or an `Upgrade:` header), change the pin.",
    );
  });

  it("pins the counts the module documents, each with what to check", () => {
    const counts = (pins: Record<string, { count: number }>) =>
      Object.fromEntries(Object.entries(pins).map(([name, pin]) => [name, pin.count]));
    const allPins = [PINNED_SITES, PINNED_GLOBAL_REFERENCES, PINNED_TEXT].flatMap(Object.values);

    expect(counts(PINNED_SITES)).toEqual({
      "substitute socket": 2,
      "node:net connection": 1,
      createRequire: 2,
      "computed load": 1,
      "literal load": 0,
    });
    expect(
      Object.entries(counts(PINNED_GLOBAL_REFERENCES)).filter(([, count]) => count > 0),
    ).toEqual([["globalThis", 1]]);
    expect(Object.values(counts(PINNED_TEXT))).toEqual([0, 0, 0]);
    expect(allPins.every((pin) => pin.check.startsWith("Look at each"))).toBe(true);
  });
});
