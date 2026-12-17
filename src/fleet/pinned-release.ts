/**
 * How an Orca release compares with the release this server was built and tested against
 * (`version` in `orca-pin.json`), and what a difference means, in this server's fixed words. The
 * operator `doctor` command, the `orca://doctor` resource, the `orca_targets` tool and the
 * `orca://targets` resource all read targets with it, and `doctor` reads the Orca CLI with it too,
 * so there is one comparison.
 */

/** Every way a release can compare with the pinned release. */
export const RELEASE_COMPARISONS = ["same", "older", "newer", "unknown"] as const;

/**
 * How a release compares with the pinned release: `unknown` when either is not a release version
 * (`major.minor.patch`), such as a prerelease, a build label or no version at all. A release this
 * server cannot compare is never guessed to be the same.
 */
export type ReleaseComparison = (typeof RELEASE_COMPARISONS)[number];

/**
 * A release version, `major.minor.patch`. Each number has at most nine digits, so it converts to
 * a number exactly and two versions never compare equal when they are not, and no leading zero, as
 * semantic versioning requires: `01.4.302` is not a release version, so it is never the same.
 */
const RELEASE_VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

/** What a difference means for a target, in one fixed sentence each way. */
const TARGET_RELEASE_NOTES: Readonly<Record<Exclude<ReleaseComparison, "same">, string>> = {
  older:
    'This target runs an older Orca than the release this server was built against: it may behave differently from what was tested, and a method this server knows may be missing there, so a call to it fails with not_supported, "The target\'s Orca does not support this operation."',
  newer:
    "This target runs a newer Orca than the release this server was built against: it may behave differently from what was tested, and commands and methods added since are not in this server's catalog, so they are unclassified and only the full tier may run them.",
  unknown:
    "This target did not report a release version (major.minor.patch) this server can compare with the release it was built against, so whether it is older or newer is not known.",
};

/**
 * Compares a reported release with the pinned release.
 *
 * @param version - The reported release, such as a target's `1.4.310`; `undefined` when none was
 *   reported.
 * @param pinnedVersion - `version` in `orca-pin.json`, such as `1.4.302`.
 * @returns `same`, `older` or `newer`, or `unknown` when either is not `major.minor.patch`.
 * @example compareWithPinnedRelease("1.4.310", "1.4.302") // "newer"
 * @example compareWithPinnedRelease("1.5.0-rc.1", "1.4.302") // "unknown"
 */
export function compareWithPinnedRelease(
  version: string | undefined,
  pinnedVersion: string,
): ReleaseComparison {
  const reported = version === undefined ? undefined : parseReleaseVersion(version);
  const pinned = parseReleaseVersion(pinnedVersion);
  if (reported === undefined || pinned === undefined) {
    return "unknown";
  }
  const order = compareNumbers(reported, pinned);
  if (order === 0) {
    return "same";
  }
  return order > 0 ? "newer" : "older";
}

/**
 * What a target's comparison means for the user.
 *
 * @param comparison - How the target's release compares with the pinned release.
 * @returns One fixed sentence, or `undefined` for the same release, which needs none.
 */
export function targetReleaseNote(comparison: ReleaseComparison): string | undefined {
  return comparison === "same" ? undefined : TARGET_RELEASE_NOTES[comparison];
}

/** The three numbers of a release version, or `undefined` for any other form. */
function parseReleaseVersion(version: string): readonly number[] | undefined {
  const match = RELEASE_VERSION.exec(version);
  return match === null ? undefined : match.slice(1).map(Number);
}

/** Below zero when `first` is the older release, zero when equal, above zero when newer. */
function compareNumbers(first: readonly number[], second: readonly number[]): number {
  const index = first.findIndex((number, position) => number !== second[position]);
  // Both have three numbers, so a differing position has a number on each side.
  return index === -1 ? 0 : (first[index] as number) - (second[index] as number);
}
