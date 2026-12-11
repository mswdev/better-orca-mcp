/**
 * Builds the `source` of a runtime-method classification row. Most of Orca's runtime methods are
 * defined under one directory, so rows name their files relative to it and this adds the prefix
 * once, which keeps the long prefix out of every row in the bundle.
 */

/** Where Orca defines its runtime methods, relative to the Orca repository. */
export const RPC_METHODS_DIRECTORY = "src/main/runtime/rpc/methods/";

/** A path that already starts at the Orca repository's root. */
const REPOSITORY_PATH = /^src\//;

/**
 * Joins source references the way a row's `source` lists them. A reference that starts with
 * `src/` is kept; any other is a file under {@link RPC_METHODS_DIRECTORY}.
 *
 * @param references - Files, each with an optional `:line`.
 * @returns The references, separated by `; `.
 * @example
 * rpcSource("git/git.ts:12", "src/main/git/diff.ts")
 * // "src/main/runtime/rpc/methods/git/git.ts:12; src/main/git/diff.ts"
 */
export function rpcSource(...references: readonly string[]): string {
  return references
    .map((reference) =>
      REPOSITORY_PATH.test(reference) ? reference : `${RPC_METHODS_DIRECTORY}${reference}`,
    )
    .join("; ");
}
