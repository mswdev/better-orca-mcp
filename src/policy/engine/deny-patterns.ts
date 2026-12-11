import {
  isOperationSurface,
  isValidOperationAddress,
  type OperationAddress,
  type OperationSurface,
} from "../../catalog/operation.js";

/**
 * Operator deny patterns (`ORCA_MCP_DENY`). The language is deliberately small:
 *
 * - A pattern is `<surface>:<name pattern>`, with the surface written out: `cli` or `rpc`.
 * - It is matched against the operation's string form (`cli:computer screenshot`,
 *   `rpc:accounts.list`), anchored at both ends: `cli:worktree` does not match `cli:worktree rm`.
 * - `*` is the only wildcard. It matches any run of characters, including none, spaces and dots:
 *   `cli:computer *` matches every `computer` subcommand, `rpc:accounts.*` every `accounts`
 *   method, `cli:*` every CLI command. Every other character matches itself.
 * - A pattern that could match no well-formed operation name is invalid (for example a capital
 *   letter in a CLI command, a doubled space, or a missing surface). Invalid patterns stop the
 *   server at startup instead of silently matching nothing.
 */

/** Separates the surface from the name, as in an operation's string form. */
const SURFACE_SEPARATOR = ":";
/** The only wildcard. */
const WILDCARD = "*";
/**
 * What a wildcard is replaced by to prove a pattern can match a well-formed name: one word for a
 * CLI command, two segments for an RPC method (an RPC name needs at least one dot).
 */
const WILDCARD_WITNESS: Readonly<Record<OperationSurface, string>> = {
  cli: "a",
  rpc: "a.a",
};
/** Characters with a meaning in a regular expression, escaped when a pattern is compiled. */
const REGEXP_SPECIAL_CHARACTERS = /[.+?^${}()|[\]\\]/g;

/** One compiled deny pattern. */
export interface DenyPattern {
  /** The pattern as the operator wrote it. Never shown to clients. */
  readonly source: string;
  /** The compiled, anchored matcher. */
  readonly matcher: RegExp;
}

/**
 * Parses one deny pattern.
 *
 * @param value - The pattern, for example `cli:computer *`.
 * @returns The compiled pattern.
 * @throws Error naming the rule that the pattern breaks. The message does not quote the pattern.
 * @example parseDenyPattern("rpc:accounts.*").matcher.test("rpc:accounts.list") // true
 */
export function parseDenyPattern(value: string): DenyPattern {
  const separatorIndex = value.indexOf(SURFACE_SEPARATOR);
  const surface = value.slice(0, separatorIndex);
  if (separatorIndex < 0 || !isOperationSurface(surface)) {
    throw new Error('a deny pattern starts with "cli:" or "rpc:"');
  }
  const namePattern = value.slice(separatorIndex + 1);
  const witness = namePattern.replaceAll(WILDCARD, WILDCARD_WITNESS[surface]);
  if (!isValidOperationAddress({ surface, name: witness })) {
    throw new Error(`a deny pattern must be able to match a well-formed ${surface} name`);
  }
  return { source: value, matcher: compilePattern(value) };
}

/**
 * Checks an operation against deny patterns.
 *
 * @param patterns - The operator's compiled patterns.
 * @param address - The operation.
 * @returns True when any pattern matches the operation's string form.
 */
export function matchesDenyPattern(
  patterns: readonly DenyPattern[],
  address: OperationAddress,
): boolean {
  const operation = `${address.surface}${SURFACE_SEPARATOR}${address.name}`;
  return patterns.some((pattern) => pattern.matcher.test(operation));
}

/** Compiles a validated pattern to an anchored regular expression. */
function compilePattern(value: string): RegExp {
  const parts = value
    .split(WILDCARD)
    .map((part) => part.replace(REGEXP_SPECIAL_CHARACTERS, "\\$&"));
  return new RegExp(`^${parts.join(".*")}$`);
}
