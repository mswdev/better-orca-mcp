/**
 * Every place the vendored client can open a connection, counted in the bundle, so that a pin
 * bump that adds, removes or disguises one fails vendoring until a person has looked at it.
 *
 * Two forms were weighed: refusing a `WebSocket` identifier that no import binds, and counting
 * the sites that build a socket against a pinned list. The first keys on a name, so an alias or
 * a computed property passes it; this takes the second. Every count is pinned together with what
 * a person checks before changing it, and a failure names the count and that check. The count
 * is read the way
 * esbuild reads the bundle (`transformSync`): comments are gone, and `define` marks only free
 * references to a global, never a local of the same name. Renaming gains nothing, because a
 * socket can come only from:
 * - a binding of the `ws` substitute: each use must build a socket (`new B(`) or read a
 *   constant (`B.OPEN`), so no alias can carry one to a site the count misses;
 * - a global that builds one (`WebSocket`, `WebSocketStream`, `EventSource`, `fetch`): never
 *   referenced; and every way to reach a global or run code from a string (`globalThis`,
 *   `global`, `self`, `window`, `eval`, `Function`, a `.constructor` read,
 *   `process.getBuiltinModule`, `process.binding`, `import()`) is pinned by count;
 * - a Node built-in: only those the pin imports (`PINNED_BUILTIN_MODULES`), `node:net` only
 *   for `createConnection` at pinned sites and `node:module` only for `createRequire`;
 * - a module loaded by a `require`: a loader is only a `const`, `let` or `var` bound to a
 *   pinned `createRequire` call, and each use of one is a `.resolve`, a load of a computed name
 *   or a load of a literal name, both pinned by count (the pin has no literal load);
 * - an HTTP upgrade: the word `upgrade` (an `upgrade` listener, an `Upgrade:` header), pinned by
 *   count (none at the pin).
 *
 * What it still cannot see:
 * - what the one pinned load of a computed name loads: the Windows security addon's loader
 *   (`src/shared/secure-storage/windows-security-addon.ts`) takes a computed path, only on
 *   Windows;
 * - a global read by a computed name through the one pinned `globalThis` reference (the Bun
 *   lookup in `src/shared/runtime/bun-compiled-executable.ts`);
 * - a property read by a computed name (`value[name]`), which could reach `constructor`, and
 *   `process` held as a value (`const { getBuiltinModule } = process`);
 * - an HTTP upgrade written by hand, with a header built at run time, on the pinned `node:net`
 *   socket (esbuild folds a constant like `"Up" + "grade"`, so that one is seen).
 * The three modules holding the socket sites are watched by hash (`entries.json`); the Windows
 * addon's and the Bun lookup's modules are not, so a change inside them is seen only by the
 * person who reviews the regenerated bundle.
 */
import { builtinModules } from "node:module";
import { transformSync } from "esbuild";
import { WS_SUBSTITUTE } from "../client-bundle.js";

/** One pinned count: how many the bundle holds at the pinned commit, and what to check first. */
export interface PinnedCount {
  readonly count: number;
  /** What a person checks at each occurrence before changing the count. */
  readonly check: string;
}

/** The kinds of site the census counts. */
export type SiteKind =
  | "substitute socket"
  | "node:net connection"
  | "createRequire"
  | "computed load"
  | "literal load";

/** What to check before changing a count of a load. */
const LOAD_CHECK =
  "Look at each one: if none can load ws or a module that opens a connection, change the pin.";

/**
 * How many sites of each kind the bundle holds at the pinned commit. Before changing a count,
 * look at each site the failure names and do what the count's `check` says.
 */
export const PINNED_SITES: Readonly<Record<SiteKind, PinnedCount>> = {
  // The request socket and the subscription socket: `new` on the substitute in
  // remote-runtime-request-own-socket.ts and remote-runtime-subscription-dial.ts.
  "substitute socket": {
    count: 2,
    check:
      "Look at each `new` on the substitute: if every one is a socket Orca's client opens to a runtime, change the pin.",
  },
  // The local runtime's Unix socket (src/cli/runtime/connection/transport.ts).
  "node:net connection": {
    count: 1,
    check:
      "Look at each createConnection call: if every one connects only to the local runtime's socket, change the pin.",
  },
  // The bundle's own `require` shim and the Windows security addon's loader.
  createRequire: {
    count: 2,
    check:
      "Look at each createRequire call: if no loader it makes can load ws or a module that opens a connection, change the pin.",
  },
  // The Windows security addon's native module, by a path computed at run time.
  "computed load": { count: 1, check: LOAD_CHECK },
  "literal load": { count: 0, check: LOAD_CHECK },
};

/** What to check before changing a count of a global that builds a socket. */
const SOCKET_GLOBAL_CHECK =
  "Look at each reference: if none opens a connection, change the pin; a socket must be built on the substitute.";
/** What to check before changing a count of a way to reach any global. */
const REACH_CHECK =
  "Look at each reference: if none reads a global by a computed name or one that opens a connection, change the pin.";
/** What to check before changing a count of a way to run code from a string. */
const CODE_CHECK =
  "Look at each reference: if none runs code that opens a connection, change the pin.";

/**
 * Free references to each global the bundle may hold at the pinned commit: the globals that
 * build a socket, and the ways to reach any global, module or code by a computed name. Before
 * changing a count, look at each reference and do what its `check` says.
 */
export const PINNED_GLOBAL_REFERENCES: Readonly<Record<string, PinnedCount>> = {
  WebSocket: { count: 0, check: SOCKET_GLOBAL_CHECK },
  WebSocketStream: { count: 0, check: SOCKET_GLOBAL_CHECK },
  EventSource: { count: 0, check: SOCKET_GLOBAL_CHECK },
  fetch: { count: 0, check: SOCKET_GLOBAL_CHECK },
  // The Bun lookup in src/shared/runtime/bun-compiled-executable.ts.
  globalThis: { count: 1, check: REACH_CHECK },
  global: { count: 0, check: REACH_CHECK },
  self: { count: 0, check: REACH_CHECK },
  window: { count: 0, check: REACH_CHECK },
  eval: { count: 0, check: CODE_CHECK },
  Function: { count: 0, check: CODE_CHECK },
  "process.getBuiltinModule": { count: 0, check: LOAD_CHECK },
  "process.binding": { count: 0, check: LOAD_CHECK },
};

/** The kinds of text the census counts. */
export type TextKind = "the word upgrade" | "a read of constructor" | "a dynamic import()";

/**
 * How many times each text appears at the pinned commit. Before changing a count, look at each
 * occurrence and do what its `check` says: Orca may one day print "please upgrade", which is no
 * HTTP upgrade.
 */
export const PINNED_TEXT: Readonly<Record<TextKind, PinnedCount>> = {
  "the word upgrade": {
    count: 0,
    check:
      "Look at each occurrence: if none is an HTTP upgrade (an `upgrade` listener or an `Upgrade:` header), change the pin.",
  },
  "a read of constructor": {
    count: 0,
    check: "Look at each read: if none reaches Function to run code from a string, change the pin.",
  },
  "a dynamic import()": { count: 0, check: LOAD_CHECK },
};

/** What to do about an import of a built-in outside the pin. */
const BUILTIN_CHECK = "Look at what it is used for: if it opens no connection, add it to the pin.";
/** What to do about a use of a tracked binding that no count sees. */
const STRAY_CHECK =
  "Write it as a counted site (a `new` on the substitute, a createConnection call, a declared loader), or teach the census its form.";

/** The Node built-ins the bundle imports at the pinned commit; any other is refused. */
export const PINNED_BUILTIN_MODULES: ReadonlySet<string> = new Set([
  "node:crypto",
  "node:fs",
  "node:module",
  "node:net",
  "node:path",
  "node:url",
  "node:zlib",
]);

/** Built-ins the bundle may import only certain names from, by name, never whole. */
export const PINNED_BUILTIN_NAMES: Readonly<Record<string, readonly string[]>> = {
  "node:net": ["createConnection"],
  "node:module": ["createRequire"],
};

/** One static import of the bundle: its module and the local names it binds. */
interface BundleImport {
  readonly module: string;
  readonly clause: string;
  readonly locals: readonly LocalBinding[];
}

/** A local name an import binds, with the name it imports (`default` or `*` for those forms). */
interface LocalBinding {
  readonly imported: string;
  readonly local: string;
}

/** A static import as esbuild writes it: `import X from"m"`, `import{a as b}from"m"`, `import*as n from"m"`. */
const STATIC_IMPORT = /\bimport\s*([^;"'()]*?)\s*from\s*"([^"]+)"\s*;?/g;
/** A string literal argument and the call's close, read just after a loader's `(`. */
const LITERAL_ARGUMENT = /^\s*(["'])([^"']*)\1\s*\)/;
/** A `const`, `let` or `var` declaration of one name, up to its `=`, at the end of a text. */
const DECLARED_NAME = /(?<![\w$.])(?:const|let|var)\s+([\w$]+)\s*=\s*$/;
/** What may follow a declared call: the end of its statement or of its declarator. */
const CALL_ENDS: ReadonlySet<string> = new Set(["", ";", ","]);
/** What each counted text looks like in the census text. */
const TEXT_PATTERNS: Readonly<Record<TextKind, RegExp>> = {
  // The word that marks an HTTP upgrade, in any case.
  "the word upgrade": /upgrade/gi,
  // A read of `constructor`, dotted or by a literal name: the way to `Function` without its name.
  "a read of constructor": /\.constructor(?![\w$])|\[\s*["'`]constructor["'`]\s*\]/g,
  "a dynamic import()": /(?<![\w$.])import\s*\(/g,
};
/** What comes just before a construction. */
const CONSTRUCTION_PREFIX = "new ";
/** The prefix of the marker each pinned global is replaced with. */
const GLOBAL_MARKER_PREFIX = "__socket_census_global_";

/**
 * Checks the bundle's socket sites, global references and network imports against the pin.
 *
 * @param code - The bundle text.
 * @returns One message per problem; empty when the bundle holds exactly the pinned sites.
 */
export function socketSites(code: string): string[] {
  const text = censusText(code);
  const imports = staticImports(text);
  const body = text.replace(STATIC_IMPORT, "");
  const uses = siteUses(imports, body);
  const usesOfKind = (kind: SiteKind) => uses.filter((use) => use.kind === kind).length;
  const references = (name: string) => body.split(globalMarker(name)).length - 1;
  const occurrences = (kind: TextKind) => body.match(TEXT_PATTERNS[kind])?.length ?? 0;
  return [
    ...compareCounts(PINNED_SITES, usesOfKind, (kind) => `${kind} sites`),
    ...uses
      .filter((use) => use.kind === "stray")
      .map((use) => `a use that is no counted site: ${use.text}. ${STRAY_CHECK}`),
    ...literalLoads(uses),
    ...compareCounts(
      PINNED_GLOBAL_REFERENCES,
      references,
      (name) => `references to the global ${name}`,
    ),
    ...builtinImports(imports),
    ...compareCounts(PINNED_TEXT, occurrences, (kind) => kind),
  ];
}

/**
 * The bundle without comments, each pinned global's free references replaced by a marker.
 *
 * @param code - The bundle text.
 * @returns The text the census reads.
 */
export function censusText(code: string): string {
  const define = Object.fromEntries(
    Object.keys(PINNED_GLOBAL_REFERENCES).map((name) => [name, globalMarker(name)]),
  );
  const options = { loader: "js", format: "esm", minifyWhitespace: true, define } as const;
  return transformSync(code, { ...options, legalComments: "none", logLevel: "silent" }).code;
}

/** What one use of a tracked binding is. */
type UseKind = SiteKind | "constant" | "resolve" | "declaration" | "stray";

/** One use of a tracked binding, with the module it loads when it is a literal load. */
interface BindingUse {
  readonly kind: UseKind;
  readonly text: string;
  readonly module?: string;
}

/** Where a use is: the body, the match's offset and the matched text. */
interface UseContext {
  readonly body: string;
  readonly at: number;
  readonly text: string;
}

/** Every use of the substitute, of `node:net`, of `createRequire` and of the loaders it makes. */
function siteUses(imports: readonly BundleImport[], body: string): BindingUse[] {
  const substitute = localsOf(imports, (item) => item.module === WS_SUBSTITUTE.specifier);
  const net = localsOf(imports, (item) => item.module === "node:net");
  const creators = localsOf(imports, (item) => item.module === "node:module");
  return [
    ...usesOf(substitute, body, classifySubstituteUse),
    ...usesOf(net, body, (use) => (isPlainCall(use) ? "node:net connection" : "stray")),
    ...usesOf(creators, body, (use) => (isDeclaredCall(use) ? "createRequire" : "stray")),
    ...usesOf(loadersMadeBy(creators, body), body, classifyLoaderUse),
  ];
}

/** Every use of the given local names in the body, classified. */
function usesOf(
  locals: readonly string[],
  body: string,
  classify: (use: UseContext) => UseKind | BindingUse,
): BindingUse[] {
  return locals.flatMap((local) =>
    [...body.matchAll(useOf(local))].map((match) => {
      const use = { body, at: match.index, text: match[0] };
      const classified = classify(use);
      return typeof classified === "string" ? { kind: classified, text: shown(use) } : classified;
    }),
  );
}

/** A use of the substitute: a socket built (`new B(`), a constant read (`B.OPEN`), or stray. */
function classifySubstituteUse(use: UseContext): UseKind {
  if (use.text.endsWith("(") && isConstruction(use)) {
    return "substitute socket";
  }
  return !isConstruction(use) && /\.[A-Z_]+$/.test(use.text) ? "constant" : "stray";
}

/** A use of a loader: its declaration, a `.resolve`, a load of a literal or a computed name. */
function classifyLoaderUse(use: UseContext): UseKind | BindingUse {
  const next = use.body.slice(use.at + use.text.length);
  if (/^=(?!=)/.test(next)) {
    return "declaration";
  }
  if (use.text.endsWith(".resolve")) {
    return "resolve";
  }
  if (!isPlainCall(use)) {
    return "stray";
  }
  const literal = LITERAL_ARGUMENT.exec(next);
  return literal === null
    ? "computed load"
    : { kind: "literal load", text: use.text, module: literal[2] ?? "" };
}

/**
 * The names declared as a loader by one of the given `createRequire` locals. Only a `const`,
 * `let` or `var` of one name counts; any other call of `createRequire` is a stray use.
 */
function loadersMadeBy(creators: readonly string[], body: string): string[] {
  return creators.flatMap((creator) =>
    [...body.matchAll(useOf(creator))]
      .map((match) => ({ body, at: match.index, text: match[0] }))
      .filter(isDeclaredCall)
      .map((use) => declaredName(use) ?? ""),
  );
}

/**
 * Each pinned count against what the census found, as one message per count that differs: the
 * count, what was found, and what to check before changing the pin.
 */
function compareCounts<Name extends string>(
  pins: Readonly<Record<Name, PinnedCount>>,
  found: (name: Name) => number,
  label: (name: Name) => string,
): string[] {
  return (Object.keys(pins) as Name[])
    .map((name) => ({ name, pin: pins[name], found: found(name) }))
    .filter(({ pin, found: count }) => count !== pin.count)
    .map(
      ({ name, pin, found: count }) =>
        `${label(name)}: found ${count}, pinned ${pin.count}. ${pin.check}`,
    );
}

/** Every load of a literal name, by the module it loads, for the person checking the count. */
function literalLoads(uses: readonly BindingUse[]): string[] {
  return uses
    .filter((use) => use.kind === "literal load")
    .map((use) => `module loaded by a require: ${use.module ?? ""}`);
}

/**
 * Imports of a Node built-in outside {@link PINNED_BUILTIN_MODULES}, and imports of a built-in
 * in {@link PINNED_BUILTIN_NAMES} that bind anything but its pinned names.
 */
function builtinImports(imports: readonly BundleImport[]): string[] {
  return imports
    .filter((item) => isBuiltin(item.module))
    .filter((item) => !PINNED_BUILTIN_MODULES.has(item.module) || !hasPinnedNames(item))
    .map(
      (item) =>
        `built-in module imported outside the pin: ${item.clause} from ${item.module}. ${BUILTIN_CHECK}`,
    );
}

/** True unless the built-in's names are pinned and the import binds another, or binds it whole. */
function hasPinnedNames(item: BundleImport): boolean {
  const names = PINNED_BUILTIN_NAMES[item.module];
  return names === undefined || item.locals.every((binding) => names.includes(binding.imported));
}

/** The bundle's static imports. */
function staticImports(text: string): BundleImport[] {
  return [...text.matchAll(STATIC_IMPORT)].map((match) => {
    const clause = (match[1] ?? "").trim();
    return { module: match[2] ?? "", clause, locals: localsOfClause(clause) };
  });
}

/** The local names an import clause binds: `X`, `{a as b,c}`, `*as n`, or a mix. */
function localsOfClause(clause: string): LocalBinding[] {
  const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? "";
  const others = clause
    .replace(/\{[^}]*\}/, "")
    .split(",")
    .map((part) => part.trim());
  const namedLocals = named
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const [imported = part, local = imported] = part.split(/\s+as\s+/);
      return { imported, local };
    });
  const otherLocals = others
    .filter((part) => part.length > 0)
    .map((part) => {
      const namespace = /^\*\s*as\s+(\S+)$/.exec(part)?.[1];
      return namespace === undefined
        ? { imported: "default", local: part }
        : { imported: "*", local: namespace };
    });
  return [...otherLocals, ...namedLocals];
}

/** The local names of the imports that match. */
function localsOf(
  imports: readonly BundleImport[],
  matches: (item: BundleImport) => boolean,
): string[] {
  return imports.filter(matches).flatMap((item) => item.locals.map((binding) => binding.local));
}

/** A use of a local name: the name, with the call or member read that follows it, if any. */
function useOf(local: string): RegExp {
  return new RegExp(
    `(?<![\\w$.])${escaped(local)}(?![\\w$])(?:\\s*\\(|\\.[A-Za-z_$][\\w$]*)?`,
    "g",
  );
}

/**
 * True for a call that is the whole value a `const`, `let` or `var` gives one name, so the name
 * holds what the call returns and nothing is done with it in passing (`createRequire(url)("ws")`).
 */
function isDeclaredCall(use: UseContext): boolean {
  return isPlainCall(use) && declaredName(use) !== undefined && CALL_ENDS.has(afterCall(use));
}

/** The character just after the call that opens at the use's `(` and closes at its match. */
function afterCall(use: UseContext): string {
  let depth = 0;
  for (let index = use.at + use.text.length - 1; index < use.body.length; index += 1) {
    if (use.body[index] === "(") depth += 1;
    if (use.body[index] === ")") depth -= 1;
    if (depth === 0) return use.body.charAt(index + 1);
  }
  return "";
}

/** The name a `const`, `let` or `var` declares just before the use, if any. */
function declaredName(use: UseContext): string | undefined {
  return DECLARED_NAME.exec(use.body.slice(0, use.at))?.[1];
}

/** True when the use is a call that is not a construction. */
function isPlainCall(use: UseContext): boolean {
  return use.text.endsWith("(") && !isConstruction(use);
}

/** True when `new ` comes just before the use. */
function isConstruction(use: UseContext): boolean {
  return (
    use.body.slice(Math.max(0, use.at - CONSTRUCTION_PREFIX.length), use.at) === CONSTRUCTION_PREFIX
  );
}

/** A use as a message shows it, with `new ` when it constructs. */
function shown(use: UseContext): string {
  return isConstruction(use) ? `${CONSTRUCTION_PREFIX}${use.text}` : use.text;
}

/** A name with `$` escaped for a regular expression. */
function escaped(name: string): string {
  return name.replace(/\$/g, "\\$");
}

/** True for a Node built-in, with or without the `node:` prefix. */
function isBuiltin(module: string): boolean {
  return module.startsWith("node:") || builtinModules.includes(module);
}

/** The marker a pinned global's free references are replaced with. */
function globalMarker(name: string): string {
  return `${GLOBAL_MARKER_PREFIX}${name.replace(/\./g, "_")}__`;
}
