import { stringsIn, valuesAtPath } from "./rpc-parameter-walk.js";

/**
 * The shapes some runtime-method parameters must have, where a value of any other shape reaches a
 * sink Orca does not guard on that path. The refused-value rules (`RPC_REFUSED_VALUES`) name the
 * values a parameter may not take; these name the only values it may. The policy gate and the
 * native backend's pins apply them with the same code (`findParameterRefusals`).
 *
 * Only strings are checked: every string at or under the parameter's path must fit. A value of
 * another type is left to Orca's schema, which refuses it for a required string
 * (`requiredString`, `src/shared/rpc-contract/rpc-param-primitives.ts:89-95` at the pinned
 * commit) and reads it as absent for an optional one (`OptionalString`, same file, `:29-35`).
 */

/**
 * The shapes a value can be required to have:
 * - `url-path`: a `/`-separated path with no empty, `.` or `..` segment, also once every percent
 *   escape is decoded and with `\` read as a separator too, so no decoding further along can turn
 *   a segment into a step up.
 * - `github-owner`: Orca's own pattern for a GitHub owner.
 * - `github-repository`: Orca's own pattern for a GitHub repository name, less `.` and `..`.
 */
export type ValueShape = "url-path" | "github-owner" | "github-repository";

/** The shape every string at one parameter of one method must have. */
export interface ValueShapeRule {
  /** The method. */
  readonly method: string;
  /** The parameter's path, in reach-table syntax. */
  readonly parameter: string;
  /** The shape its values must have. */
  readonly shape: ValueShape;
  /** Why, in words a client can act on. */
  readonly reason: string;
  /** Where Orca reads the value, at the pinned commit. */
  readonly source: string;
}

/** Orca's GitHub owner pattern (`src/shared/github/repositories/owner-slug.ts:2-4`). */
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** Orca's GitHub repository pattern (`src/main/github/repositories/github-api-repository-validation.ts:12`). */
const GITHUB_REPOSITORY_PATTERN = /^[A-Za-z0-9._-]+$/;
/** The segments that step nowhere or up a level in a path. */
const DOT_SEGMENTS: readonly string[] = [".", ".."];
/** What separates a path's segments: `/`, and `\`, which some servers read as one. */
const PATH_SEPARATOR_PATTERN = /[/\\]/;
/** One percent escape. */
const PERCENT_ESCAPE_PATTERN = /%([0-9A-Fa-f]{2})/g;
/** How many times a value is percent-decoded; one that still holds an escape after that is refused. */
const MAX_PERCENT_DECODINGS = 4;
/** The base of a percent escape's two digits. */
const HEXADECIMAL = 16;

/** Where `github.prFileContents` joins `path` and `oldPath` into a `gh api` path, at the pinned commit. */
const PR_FILE_CONTENTS_SOURCE =
  "src/main/github/pull-requests/files/pull-request-file-contents.ts:22-24,51 (encodeGitHubContentPath encodes each segment and keeps `.` and `..`); src/main/runtime/rpc/methods/source-control/github/github-pull-request-methods.ts:104-117";
/** Why `path` and `oldPath` must be a plain path. */
const PR_FILE_PATH_REASON =
  "Orca joins it into the path of a `gh api` request and keeps `.` and `..` segments, so it must be a file's path with no empty, `.` or `..` segment, also once percent escapes are decoded";
/** Where a work-item preview with a host skips Orca's slug check and builds its `gh api` path. */
const WORK_ITEM_PREVIEW_SOURCE =
  "src/main/github/repositories/github-work-item-link-repository.ts:20-23,36-41 (with `host`, no slug check; with `preview`, any repository on that host); src/main/github/client/fetch/work-item-preview.ts:187,194,200 (the `gh api` path, unencoded); src/main/github/repositories/github-api-repository-validation.ts:10-34";

/**
 * Every parameter that must have a shape, by method.
 *
 * `github.prFileContents`'s `prRepo` has no row: Orca drops a `prRepo` whose owner or repository
 * breaks its own slug patterns before it builds any address, and answers empty contents
 * (`resolveGitHubApiRepository`, `src/main/github/repositories/github-api-repository.ts:175-177`).
 */
export const RPC_VALUE_SHAPE_RULES: readonly ValueShapeRule[] = [
  ...["path", "oldPath"].map((parameter) => ({
    method: "github.prFileContents",
    parameter,
    shape: "url-path" as const,
    reason: PR_FILE_PATH_REASON,
    source: PR_FILE_CONTENTS_SOURCE,
  })),
  {
    method: "github.workItemByOwnerRepo",
    parameter: "owner",
    shape: "github-owner",
    reason:
      "with `preview` and `host`, Orca skips its own owner check and joins it into the path of a `gh api` request unencoded, so it must fit Orca's owner pattern: a letter or digit, then letters, digits, `_` or `-`",
    source: WORK_ITEM_PREVIEW_SOURCE,
  },
  {
    method: "github.workItemByOwnerRepo",
    parameter: "ownerRepo",
    shape: "github-repository",
    reason:
      "with `preview` and `host`, Orca skips its own repository check and joins it into the path of a `gh api` request unencoded, so it must fit Orca's repository pattern: letters, digits, `.`, `_` or `-`, and not `.` or `..`",
    source: WORK_ITEM_PREVIEW_SOURCE,
  },
];

/** Whether one string has each shape. */
const SHAPE_CHECKS: Readonly<Record<ValueShape, (value: string) => boolean>> = {
  "url-path": hasOnlyNamedSegments,
  "github-owner": (value) => GITHUB_OWNER_PATTERN.test(value),
  "github-repository": (value) =>
    GITHUB_REPOSITORY_PATTERN.test(value) && !DOT_SEGMENTS.includes(value),
};

/**
 * Whether one string has a shape.
 *
 * @param shape - The shape.
 * @param value - One string found at a rule's parameter.
 * @returns True when the value fits.
 * @example fitsValueShape("url-path", "src/a.ts") // true
 * @example fitsValueShape("url-path", "src/%2e%2e/a.ts") // false
 */
export function fitsValueShape(shape: ValueShape, value: string): boolean {
  return SHAPE_CHECKS[shape](value);
}

/**
 * The shape rules one call breaks: those of its method with a string at or under the rule's path
 * that does not fit.
 *
 * @param method - The method name.
 * @param params - The call's parameters, as plain JSON.
 * @param rules - The rules to apply; the checked-in table by default.
 * @returns The rules broken, in table order; empty when every value fits.
 */
export function findMisshapenValues(
  method: string,
  params: Readonly<Record<string, unknown>>,
  rules: readonly ValueShapeRule[] = RPC_VALUE_SHAPE_RULES,
): ValueShapeRule[] {
  return rules.filter(
    (rule) =>
      rule.method === method &&
      stringsIn(valuesAtPath(params, rule.parameter)).some(
        (value) => !fitsValueShape(rule.shape, value),
      ),
  );
}

/** Whether a path has only named segments, before and after its percent escapes are decoded. */
function hasOnlyNamedSegments(value: string): boolean {
  const decoded = percentDecoded(value);
  if (decoded === undefined) {
    return false;
  }
  return decoded
    .split(PATH_SEPARATOR_PATTERN)
    .every((segment) => segment !== "" && !DOT_SEGMENTS.includes(segment));
}

/**
 * A value with its percent escapes decoded again and again until none is left. Decoding never
 * removes a separator or a dot, so a segment that is `.` or `..` before is one after. Undefined when
 * escapes remain after {@link MAX_PERCENT_DECODINGS} rounds, which no file's path needs.
 */
function percentDecoded(value: string): string | undefined {
  let current = value;
  for (let round = 0; round <= MAX_PERCENT_DECODINGS; round += 1) {
    const next = current.replace(PERCENT_ESCAPE_PATTERN, (_escape, digits: string) =>
      String.fromCharCode(Number.parseInt(digits, HEXADECIMAL)),
    );
    if (next === current) {
      return current;
    }
    current = next;
  }
  return undefined;
}
