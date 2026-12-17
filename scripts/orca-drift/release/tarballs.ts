/**
 * Downloads the two server tarballs the image installs and settles each one's checksum: computed
 * from the downloaded file, then compared with every checksum the release publishes for it.
 */
import { join } from "node:path";
import type { OrcaPin } from "../../../src/config/orca-pin.js";
import {
  type ChecksumSource,
  confirmChecksum,
  parseChecksumFile,
  sha256OfFile,
} from "./checksums.js";
import type { OrcaRelease, ReleaseAsset, ReleaseSource } from "./github-releases.js";

/** The checksum file Orca attaches to its releases (present at v1.4.302 and later). */
export const CHECKSUM_FILE_NAME = "orca-server-sha256sums.txt";

/** Orca's names for the two architectures the image is built for. */
export type TarballArchitecture = "x64" | "arm64";

/** One tarball's settled checksum. */
export interface TarballCheck {
  readonly architecture: TarballArchitecture;
  readonly file: string;
  /** Computed from the downloaded file. */
  readonly sha256: string;
  /** What confirmed it; empty when the release publishes no checksum for the file. */
  readonly confirmedBy: readonly ChecksumSource[];
}

/** Where to download and what from. */
export interface TarballDownload {
  readonly releases: ReleaseSource;
  readonly release: OrcaRelease;
  /** The directory to download into. */
  readonly directory: string;
}

/**
 * Downloads both tarballs named in the current pin from the new release and settles their
 * checksums.
 *
 * @param pin - The current pin, for the tarball file names.
 * @param download - The release, its source and where to download.
 * @returns Both checks, x64 first.
 * @throws Error when the release lacks a tarball, a download fails or a checksum differs.
 */
export async function checkTarballs(
  pin: OrcaPin,
  download: TarballDownload,
): Promise<TarballCheck[]> {
  const published = await readChecksumFile(download);
  const architectures: TarballArchitecture[] = ["x64", "arm64"];
  const checks: TarballCheck[] = [];
  for (const architecture of architectures) {
    const asset = findAsset(download.release, pin.serverTarballs[architecture].file);
    checks.push(await checkTarball({ architecture, asset, published }, download));
  }
  return checks;
}

/** One tarball to check, and the release's checksum file. */
interface TarballToCheck {
  readonly architecture: TarballArchitecture;
  readonly asset: ReleaseAsset;
  readonly published: ReadonlyMap<string, string>;
}

/** Downloads one tarball, computes its checksum and compares it with the published ones. */
async function checkTarball(
  tarball: TarballToCheck,
  download: TarballDownload,
): Promise<TarballCheck> {
  const { architecture, asset, published } = tarball;
  const file = join(download.directory, asset.name);
  await download.releases.download(asset, file);
  const sha256 = await sha256OfFile(file);
  const confirmedBy = confirmChecksum(asset.name, sha256, {
    checksumFile: published.get(asset.name),
    assetDigest: asset.digest,
  });
  return { architecture, file: asset.name, sha256, confirmedBy };
}

/** The release's checksum file, or no checksums when it has none. */
async function readChecksumFile(download: TarballDownload): Promise<Map<string, string>> {
  const asset = download.release.assets.find((entry) => entry.name === CHECKSUM_FILE_NAME);
  if (asset === undefined) {
    return new Map();
  }
  return parseChecksumFile(await download.releases.readText(asset));
}

/** The release's asset with this name. */
function findAsset(release: OrcaRelease, name: string): ReleaseAsset {
  const asset = release.assets.find((entry) => entry.name === name);
  if (asset === undefined) {
    throw new Error(`Orca's ${release.tag} has no ${name}.`);
  }
  return asset;
}
