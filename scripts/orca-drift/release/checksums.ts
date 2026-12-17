/**
 * Checksums of the server tarballs. The pin's checksum is always computed from the downloaded file;
 * it is then compared with every checksum Orca publishes for it: the `orca-server-sha256sums.txt`
 * file Orca attaches to its releases, and the digest GitHub records for each release asset.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** A SHA-256 digest in lowercase hex. */
const SHA256_HEX = /^[0-9a-f]{64}$/;
/** One line of `sha256sum` output: the digest, a space, then a space or `*` and the file name. */
const CHECKSUM_LINE = /^([0-9a-f]{64}) [ *](.+)$/;
/** How GitHub writes an asset's digest. */
const DIGEST_PREFIX = "sha256:";

/** The checksums published for one file, where there are any. */
export interface PublishedChecksums {
  /** From Orca's checksum file; undefined when the release has none or it omits the file. */
  readonly checksumFile: string | undefined;
  /** GitHub's digest of the asset, without its `sha256:` prefix; undefined when it has none. */
  readonly assetDigest: string | undefined;
}

/** Where a computed checksum was confirmed. */
export type ChecksumSource = "checksum file" | "asset digest";

/**
 * The SHA-256 of a file's bytes, read as a stream so a large tarball is never held whole.
 *
 * @param path - The file.
 * @returns The digest in lowercase hex.
 */
export async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/**
 * Reads a `sha256sum` file: one `<digest>  <name>` line per file. Blank lines are skipped; any
 * other line that is not a checksum line is refused, so a damaged file is never half read.
 *
 * @param text - The file's text.
 * @returns Each file name's digest.
 * @throws Error naming the first line that is not a checksum line.
 */
export function parseChecksumFile(text: string): Map<string, string> {
  const checksums = new Map<string, string>();
  for (const line of text.split(/\r?\n/).filter((row) => row.trim() !== "")) {
    const match = CHECKSUM_LINE.exec(line.trim());
    if (match === null) {
      throw new Error(`The checksum file has a line that is not "<sha256>  <file>": ${line}`);
    }
    checksums.set(match[2] ?? "", match[1] ?? "");
  }
  return checksums;
}

/**
 * A GitHub asset digest without its prefix.
 *
 * @param digest - The asset's `digest` field, such as `sha256:ab12...`, or null when absent.
 * @returns The hex digest, or undefined when the asset has no SHA-256 digest.
 */
export function sha256OfAssetDigest(digest: string | null | undefined): string | undefined {
  if (!digest?.startsWith(DIGEST_PREFIX)) {
    return undefined;
  }
  const hex = digest.slice(DIGEST_PREFIX.length);
  return SHA256_HEX.test(hex) ? hex : undefined;
}

/**
 * Compares a computed checksum with what is published for the file.
 *
 * @param file - The file name, for the error.
 * @param computed - The SHA-256 computed from the downloaded file.
 * @param published - What Orca and GitHub publish for it.
 * @returns The sources that confirmed it; empty when nothing is published.
 * @throws Error when a published checksum differs from the computed one.
 */
export function confirmChecksum(
  file: string,
  computed: string,
  published: PublishedChecksums,
): ChecksumSource[] {
  const candidates: [ChecksumSource, string | undefined][] = [
    ["checksum file", published.checksumFile],
    ["asset digest", published.assetDigest],
  ];
  const known = candidates.filter((candidate): candidate is [ChecksumSource, string] =>
    Boolean(candidate[1]),
  );
  const differing = known.filter(([, value]) => value !== computed).map(([source]) => source);
  if (differing.length > 0) {
    throw new Error(
      `${file}: the downloaded file's SHA-256 differs from the release's ${differing.join(" and ")}.`,
    );
  }
  return known.map(([source]) => source);
}
