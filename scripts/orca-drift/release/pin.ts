/**
 * The pin's side of a bump: whether a release is newer than the pinned one, and the new
 * `orca-pin.json` for it. The pin's schema is the server's own (`src/config/orca-pin.ts`), so a pin
 * this module writes is one the server, the image and the scripts accept.
 */
import { type OrcaPin, OrcaPinSchema } from "../../../src/config/orca-pin.js";

/** A release tag as Orca names its releases: `v` and three numbers. */
const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
/** Indentation of the pin file, as it is committed. */
const JSON_INDENT = 2;

/** What to do with a release, compared with the pin. */
export type BumpDecision = "up-to-date" | "ahead" | "bump";

/** The checksum of one server tarball, computed from the downloaded file. */
export interface TarballChecksum {
  readonly sha256: string;
}

/** What a new pin is made of. */
export interface NewPinInput {
  /** The release tag, `v<version>`. */
  readonly tag: string;
  /** The commit the tag points to. */
  readonly commit: string;
  /** Each server tarball's checksum, by Orca's architecture name. */
  readonly checksums: { readonly x64: TarballChecksum; readonly arm64: TarballChecksum };
}

/**
 * The version of a release tag.
 *
 * @param tag - A tag such as `v1.4.312`.
 * @returns The version without its `v`, such as `1.4.312`.
 * @throws Error when the tag is not `v` and three numbers.
 */
export function versionOfTag(tag: string): string {
  if (!RELEASE_TAG.test(tag)) {
    throw new Error(`"${tag}" is not a release tag (v and three numbers, such as v1.4.312).`);
  }
  return tag.slice(1);
}

/**
 * Turns what a person typed for a release into its tag: `1.4.312` and `v1.4.312` both name
 * `v1.4.312`.
 *
 * @param release - The release as typed.
 * @returns The tag.
 * @throws Error when it names no release version.
 */
export function releaseTag(release: string): string {
  const tag = release.startsWith("v") ? release : `v${release}`;
  versionOfTag(tag);
  return tag;
}

/**
 * Compares two release versions number by number.
 *
 * @param left - A version such as `1.4.302`.
 * @param right - Another version.
 * @returns Negative when `left` is older, zero when equal, positive when newer.
 */
export function compareVersions(left: string, right: string): number {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  const index = leftParts.findIndex((part, position) => part !== rightParts[position]);
  return index === -1 ? 0 : (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
}

/**
 * Decides what a release means for the pin: nothing when the pin already names it, nothing when
 * the pin is newer (a release Orca withdrew, or a person pinned ahead), a bump otherwise.
 *
 * @param pin - The current pin.
 * @param tag - The release's tag.
 * @returns The decision.
 */
export function decideBump(pin: OrcaPin, tag: string): BumpDecision {
  const order = compareVersions(versionOfTag(tag), pin.version);
  if (order === 0) {
    return "up-to-date";
  }
  return order < 0 ? "ahead" : "bump";
}

/**
 * Builds the pin for a release, keeping the tarball file names of the current pin.
 *
 * @param current - The current pin, for the tarball file names.
 * @param input - The release's tag, commit and checksums.
 * @returns The validated new pin.
 * @throws Error when a value does not fit the pin's schema.
 */
export function buildPin(current: OrcaPin, input: NewPinInput): OrcaPin {
  const { x64, arm64 } = current.serverTarballs;
  return OrcaPinSchema.parse({
    version: versionOfTag(input.tag),
    tag: input.tag,
    commit: input.commit,
    serverTarballs: {
      x64: { file: x64.file, sha256: input.checksums.x64.sha256 },
      arm64: { file: arm64.file, sha256: input.checksums.arm64.sha256 },
    },
  });
}

/**
 * The pin file's text, in the committed layout: keys in the schema's order, two-space indent and a
 * final newline.
 *
 * @param pin - The pin.
 * @returns The file's text.
 */
export function serializePin(pin: OrcaPin): string {
  return `${JSON.stringify(pin, null, JSON_INDENT)}\n`;
}
