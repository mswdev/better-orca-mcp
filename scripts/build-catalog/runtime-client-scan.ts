/**
 * Finds where Orca's CLI builds a runtime client, and which of its files load the client class as
 * a value, by reading the source text. Every client the CLI builds reaches some runtime: the one
 * the caller chose, or another. `runtime-clients.ts` compares what this finds with a reviewed list.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

/** One source file of Orca's CLI. */
export interface OrcaSourceFile {
  /** Path relative to the Orca repository, with forward slashes. */
  readonly file: string;
  /** The file's text. */
  readonly text: string;
}

/** One place the CLI builds a runtime client. */
export interface RuntimeClientConstruction {
  /** Path of the file, relative to the Orca repository. */
  readonly file: string;
  /** The nearest named function, method, property or handler key that holds it. */
  readonly scope: string;
  /** The `new` expression with whitespace collapsed, such as `new RuntimeClient(a, b, null, id)`. */
  readonly call: string;
}

/** Orca's CLI sources, relative to the Orca repository. */
export const ORCA_CLI_DIRECTORY = "src/cli";
/** The module that defines `RuntimeClient`, without its extension. */
export const RUNTIME_CLIENT_MODULE = "src/cli/runtime/client";
/** The scope of a construction outside every named function. */
export const MODULE_SCOPE = "(module)";

/** A `new` expression: the keyword, then its callee. */
const NEW_KEYWORD = /\bnew\s+/g;
/** A callee that names the runtime client class; `RuntimeClientError` and its kin do not. */
const RUNTIME_CLIENT_CALLEE = /RuntimeClient(?!\w*Error)/;
/** An identifier path, such as `RuntimeClient` or `clients.RuntimeClient`. */
const IDENTIFIER_PATH = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/;
/** A `.member` chain after a parenthesised callee. */
const MEMBER_CHAIN = /^(?:\.[A-Za-z_$][\w$]*)*/;
/** Leading whitespace of a line. */
const INDENT = /^\s*/;
/** A line that closes a bracket, such as the end of a multi-line signature: it opens no scope. */
const CLOSING_LINE = /^\s*[)\]}>]/;
/** Words a line can start with that look like a method but declare nothing. */
const CONTROL_WORDS: ReadonlySet<string> = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "function",
]);
/** Lines that declare a named scope, each capturing its name. */
const SCOPE_DECLARATIONS: readonly RegExp[] = [
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\b.*(?:=>|\bfunction\b)/,
  /^(?:async\s+)?([A-Za-z_$][\w$]*|'[^']+'|"[^"]+")\s*:\s*(?:async\s*)?(?:<[^>]*>)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/,
  /^(?:async\s+)?([A-Za-z_$][\w$]*|'[^']+'|"[^"]+")\s*:\s*(?:async\s+)?function\b/,
  /^(?:(?:public|private|protected|static|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\(.*\)\s*(?::.*)?\{$/,
];
/** A static import of named bindings, capturing `type` (if any), the bindings and the specifier. */
const NAMED_IMPORT = /import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
/** A default or namespace import, capturing the specifier. */
const WHOLE_IMPORT =
  /import\s+(?!type\b)(?:[A-Za-z_$][\w$]*|\*\s+as\s+[A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"]/g;
/** A dynamic import, capturing the specifier. */
const DYNAMIC_IMPORT = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
/** A class that extends the client. */
const EXTENDS_CLIENT = /\bextends\s+RuntimeClient\b/;
/** The binding that loads the class as a value in a named import. */
const VALUE_BINDING = /^RuntimeClient(?:\s+as\s+[A-Za-z_$][\w$]*)?$/;
/** How far a backslash and the character it escapes move a string scan. */
const ESCAPE_LENGTH = 2;
/** Source files that are not tests. */
const SOURCE_FILE = /\.ts$/;
const TEST_FILE = /\.test\.ts$/;

/**
 * Reads every non-test TypeScript file under Orca's `src/cli`.
 *
 * @param sourceDirectory - The Orca checkout.
 * @returns The files, sorted by path.
 */
export function readOrcaCliSources(sourceDirectory: string): OrcaSourceFile[] {
  const root = join(sourceDirectory, ORCA_CLI_DIRECTORY);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((path) => path.split("\\").join("/"))
    .filter((path) => SOURCE_FILE.test(path) && !TEST_FILE.test(path))
    .sort()
    .map((path) => ({
      file: `${ORCA_CLI_DIRECTORY}/${path}`,
      text: readFileSync(join(root, path), "utf8"),
    }));
}

/**
 * Lists every `new` expression whose callee names the runtime client class: `new RuntimeClient(`,
 * `new RuntimeClientClass(`, `new (await loadRuntimeClientClass())(` and any other callee that
 * mentions it.
 *
 * @param files - The sources.
 * @returns Each construction, in file order.
 */
export function findRuntimeClientConstructions(
  files: readonly OrcaSourceFile[],
): RuntimeClientConstruction[] {
  return files.flatMap((source) =>
    [...source.text.matchAll(NEW_KEYWORD)].flatMap((match) => {
      const call = newExpressionAt(source.text, match.index + match[0].length);
      if (call === undefined || !RUNTIME_CLIENT_CALLEE.test(call.callee)) {
        return [];
      }
      const scope = enclosingScope(source.text, match.index);
      return [{ file: source.file, scope, call: collapse(`new ${call.text}`) }];
    }),
  );
}

/**
 * Lists the files that load `RuntimeClient` as a value: a named import of it that is not
 * type-only, a default or namespace import of its module, a dynamic import of its module, or a
 * class that extends it. A file that can build a client under another name is one of these.
 *
 * @param files - The sources.
 * @returns The paths, sorted.
 */
export function findRuntimeClientImporters(files: readonly OrcaSourceFile[]): string[] {
  return files.filter((source) => loadsClientValue(source)).map((source) => source.file);
}

/** True when the file loads the client class as a value. */
function loadsClientValue(source: OrcaSourceFile): boolean {
  const importsModule = (specifier: string) => resolvesToClient(source.file, specifier);
  const named = [...source.text.matchAll(NAMED_IMPORT)].some(
    (match) => match[1] === undefined && importsModule(match[3]) && hasValueBinding(match[2]),
  );
  const whole = [...source.text.matchAll(WHOLE_IMPORT)].some((match) => importsModule(match[1]));
  const dynamic = [...source.text.matchAll(DYNAMIC_IMPORT)].some((match) =>
    importsModule(match[1]),
  );
  return named || whole || dynamic || EXTENDS_CLIENT.test(source.text);
}

/** True when a named import's bindings include `RuntimeClient` as a value, not `type RuntimeClient`. */
function hasValueBinding(bindings: string): boolean {
  return bindings.split(",").some((binding) => VALUE_BINDING.test(binding.trim()));
}

/** True when a relative specifier in a file resolves to the client's module. */
function resolvesToClient(file: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) {
    return false;
  }
  const resolved = posix.join(posix.dirname(file), specifier).replace(/\.(?:js|ts)$/, "");
  return resolved === RUNTIME_CLIENT_MODULE;
}

/** The callee and full text of the `new` expression whose callee starts at `start`. */
function newExpressionAt(
  text: string,
  start: number,
): { readonly callee: string; readonly text: string } | undefined {
  const calleeEnd = calleeEndAt(text, start);
  if (calleeEnd === undefined) {
    return undefined;
  }
  const open = text.slice(calleeEnd).search(/\S/) + calleeEnd;
  if (text[open] !== "(") {
    return undefined;
  }
  const close = matchingParenthesis(text, open);
  return { callee: text.slice(start, calleeEnd), text: text.slice(start, close + 1) };
}

/** Where a callee ends: an identifier path, or a parenthesised expression and its members. */
function calleeEndAt(text: string, start: number): number | undefined {
  const rest = text.slice(start);
  if (!rest.startsWith("(")) {
    const path = IDENTIFIER_PATH.exec(rest);
    return path === null ? undefined : start + path[0].length;
  }
  const close = matchingParenthesis(text, start);
  const members = MEMBER_CHAIN.exec(text.slice(close + 1));
  return close + 1 + (members?.[0].length ?? 0);
}

/**
 * The index of the parenthesis that closes the one at `open`, skipping string literals. The text
 * is the end when it never closes, so a cut file still yields a construction to review.
 */
function matchingParenthesis(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const character = text[index];
    if (character === "'" || character === '"' || character === "`") {
      index = stringEnd(text, index);
      continue;
    }
    depth += character === "(" ? 1 : character === ")" ? -1 : 0;
    if (depth === 0) {
      return index;
    }
  }
  return text.length - 1;
}

/** The index of the quote that ends the string literal starting at `start`. */
function stringEnd(text: string, start: number): number {
  const quote = text[start];
  let index = start + 1;
  while (index < text.length && text[index] !== quote) {
    index += text[index] === "\\" ? ESCAPE_LENGTH : 1;
  }
  return index;
}

/**
 * The nearest named scope around an offset: walking up from its line, each line less indented
 * than any seen so far opens a scope around it, and the first that declares a name is the one. A
 * line that starts by closing a bracket, such as `): Promise<void> {`, ends a signature and is
 * passed over. Orca's sources are formatted, so indentation follows nesting.
 */
function enclosingScope(text: string, offset: number): string {
  const lines = text.slice(0, offset).split("\n");
  let indent = indentOf(lines[lines.length - 1] ?? "");
  for (let index = lines.length - 2; index >= 0; index -= 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "" || CLOSING_LINE.test(line) || indentOf(line) >= indent) {
      continue;
    }
    indent = indentOf(line);
    const name = declaredName(line.trim());
    if (name !== undefined) {
      return name;
    }
  }
  return MODULE_SCOPE;
}

/** How far a line is indented. */
function indentOf(line: string): number {
  return INDENT.exec(line)?.[0].length ?? 0;
}

/** The name a line declares a scope for, if it declares one. */
function declaredName(line: string): string | undefined {
  for (const declaration of SCOPE_DECLARATIONS) {
    const name = declaration.exec(line)?.[1];
    if (name !== undefined && !CONTROL_WORDS.has(name)) {
      return name.replace(/^['"]|['"]$/g, "");
    }
  }
  return undefined;
}

/** Collapses whitespace and the spaces and trailing commas a formatter puts inside parentheses. */
function collapse(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/\(\s/g, "(")
    .replace(/,?\s\)/g, ")");
}
