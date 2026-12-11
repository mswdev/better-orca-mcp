/**
 * Fingerprints of the Orca declarations the hand-written facade (`orca-client.d.ts`) describes.
 * A fingerprint is the SHA-256 of a declaration's source text with whitespace collapsed: for a
 * function, its head up to the body; for a class or interface, the whole block; for a constant
 * or type alias, the whole statement. When Orca changes one, the vendoring run fails until a
 * person has compared the facade with the new declaration and recorded the new fingerprint in
 * `entries.json`.
 */
import { createHash } from "node:crypto";

/** Characters after which a `{` opens a type, not a function body. */
const TYPE_POSITION_CHARACTERS = new Set([":", "|", "&", "<", ",", "(", "?"]);
/** A line ending in one of these continues the statement on the next line. */
const CONTINUING_LINE_ENDINGS = new Set(["=", "|", "&", ",", "(", "<", "?", ":", "."]);
/** A line starting with one of these continues the statement from the line before. */
const CONTINUING_LINE_STARTS = new Set(["|", "&", ".", "?", ":", "=", ">"]);

/** What kind of declaration a name has, which decides where its fingerprinted text ends. */
type DeclarationKind = "function" | "block" | "statement";

/**
 * The fingerprint of one exported declaration.
 *
 * @param source - The defining module's source text.
 * @param name - The exported name.
 * @returns The SHA-256 hex digest of the declaration's normalized text.
 * @throws Error when the module does not declare the name exactly once.
 */
export function declarationFingerprint(source: string, name: string): string {
  const normalized = declarationText(source, name).replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalized).digest("hex");
}

/**
 * The text of one exported declaration, as described in this module's comment.
 *
 * @param source - The defining module's source text.
 * @param name - The exported name.
 * @returns The declaration's source text.
 * @throws Error when the module does not declare the name exactly once.
 */
export function declarationText(source: string, name: string): string {
  const pattern = new RegExp(
    `^export\\s+(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?(function|class|interface|const|let|type)\\s+${name}\\b`,
    "gm",
  );
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(`expected one exported declaration of ${name}, found ${matches.length}`);
  }
  const [match] = matches;
  const start = match?.index ?? 0;
  const end = declarationEnd(source, start, kindOf(match?.[1] ?? ""));
  return source.slice(start, end);
}

/** Maps a declaration keyword to how its text is delimited. */
function kindOf(keyword: string): DeclarationKind {
  if (keyword === "function") {
    return "function";
  }
  return keyword === "class" || keyword === "interface" ? "block" : "statement";
}

/** Where a declaration's fingerprinted text ends. */
function declarationEnd(source: string, start: number, kind: DeclarationKind): number {
  if (kind === "function") {
    return functionHeadEnd(source, start);
  }
  return kind === "block" ? blockEnd(source, start) : statementEnd(source, start);
}

/** The index of a function's body brace: the first `{` at depth 0 after its parameters. */
function functionHeadEnd(source: string, start: number): number {
  let depth = 0;
  let hasParameters = false;
  for (const index of codeIndexes(source, start)) {
    const character = source[index] ?? "";
    if (depth === 0 && character === "{" && hasParameters && !isTypePosition(source, index)) {
      return index;
    }
    depth += depthChange(character);
    hasParameters ||= depth === 0 && character === ")";
  }
  throw new Error("a function declaration has no body");
}

/** The index just past the closing brace of a class or interface. */
function blockEnd(source: string, start: number): number {
  let depth = 0;
  let isOpen = false;
  for (const index of codeIndexes(source, start)) {
    const character = source[index] ?? "";
    depth += depthChange(character);
    isOpen ||= character === "{";
    if (isOpen && depth === 0) {
      return index + 1;
    }
  }
  throw new Error("a class or interface declaration is not closed");
}

/** The index of the `;` or newline that ends a constant or type alias. */
function statementEnd(source: string, start: number): number {
  let depth = 0;
  for (const index of codeIndexes(source, start)) {
    const character = source[index] ?? "";
    depth += depthChange(character);
    const isBreak = character === ";" || (character === "\n" && !continuesAfter(source, index));
    if (depth === 0 && isBreak) {
      return index;
    }
  }
  return source.length;
}

/** True when the statement goes on past the newline at `index`. */
function continuesAfter(source: string, index: number): boolean {
  const before = source.slice(0, index).trimEnd();
  const after = source.slice(index).trimStart();
  return (
    CONTINUING_LINE_ENDINGS.has(before.at(-1) ?? "") ||
    before.endsWith("=>") ||
    CONTINUING_LINE_STARTS.has(after[0] ?? "")
  );
}

/** True when a `{` at `index` opens a type rather than a body. */
function isTypePosition(source: string, index: number): boolean {
  const before = source.slice(0, index).trimEnd();
  return TYPE_POSITION_CHARACTERS.has(before.at(-1) ?? "") || before.endsWith("=>");
}

/** +1 for an opening bracket, -1 for a closing one, 0 otherwise. */
function depthChange(character: string): number {
  if (character === "(" || character === "[" || character === "{") {
    return 1;
  }
  return character === ")" || character === "]" || character === "}" ? -1 : 0;
}

/** Indexes of code characters from `start`, skipping string literals and comments. */
function* codeIndexes(source: string, start: number): Generator<number> {
  let index = start;
  while (index < source.length) {
    const next = skipLiteral(source, index);
    if (next === index) {
      yield index;
      index += 1;
    } else {
      index = next;
    }
  }
}

/** The index past a string or comment starting at `index`, or `index` when none starts there. */
function skipLiteral(source: string, index: number): number {
  const character = source[index];
  const following = source[index + 1];
  if (character === "/" && following === "/") {
    const newline = source.indexOf("\n", index);
    return newline === -1 ? source.length : newline;
  }
  if (character === "/" && following === "*") {
    const close = source.indexOf("*/", index + 2);
    return close === -1 ? source.length : close + 2;
  }
  if (character === '"' || character === "'" || character === "`") {
    return quotedEnd(source, index, character);
  }
  return index;
}

/** The index past a quoted literal that starts at `index`. */
function quotedEnd(source: string, index: number, quote: string): number {
  let cursor = index + 1;
  while (cursor < source.length && source[cursor] !== quote) {
    cursor += source[cursor] === "\\" ? 2 : 1;
  }
  return cursor + 1;
}
