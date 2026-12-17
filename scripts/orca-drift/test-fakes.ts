/**
 * Hand-written fakes for the bump's tests: a release source that serves releases from memory, so
 * no test reaches GitHub. Only tests import this file.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { OrcaRelease, ReleaseAsset, ReleaseSource } from "./release/github-releases.js";
import { CHECKSUM_FILE_NAME } from "./release/tarballs.js";

/** The server tarballs' names, as the pin has them. */
export const TARBALL_FILES = {
  x64: "orca-server-linux-x64.tar.gz",
  arm64: "orca-server-linux-arm64.tar.gz",
} as const;

/** How a fake release publishes checksums. */
export interface FakeReleaseOptions {
  readonly tag: string;
  readonly commit: string;
  /** Each file's content, by name. */
  readonly files: Readonly<Record<string, string>>;
  /** Attach a checksum file listing these files' true digests (or the ones given). */
  readonly checksumFile?: Readonly<Record<string, string>> | "true digests";
  /** Record GitHub asset digests: the true ones unless false. */
  readonly assetDigests?: boolean;
}

/**
 * The SHA-256 of a text's UTF-8 bytes.
 *
 * @param text - The text.
 * @returns The hex digest.
 */
export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** One release held in memory, with its files. */
interface StoredRelease {
  readonly release: OrcaRelease;
  readonly commit: string;
  readonly contents: ReadonlyMap<string, string>;
}

/** A {@link ReleaseSource} over releases held in memory; it records what was downloaded. */
export class FakeReleases implements ReleaseSource {
  /** The URLs downloaded or read, in order. */
  readonly fetched: string[] = [];
  private readonly stored = new Map<string, StoredRelease>();

  /**
   * @param latest - The tag `latestRelease` answers with.
   * @param releases - The releases it serves.
   */
  constructor(
    private readonly latest: string,
    releases: readonly FakeReleaseOptions[],
  ) {
    for (const options of releases) {
      this.stored.set(options.tag, store(options));
    }
  }

  /** @inheritdoc */
  async latestRelease(): Promise<OrcaRelease> {
    return this.find(this.latest).release;
  }

  /** @inheritdoc */
  async release(tag: string): Promise<OrcaRelease> {
    return this.find(tag).release;
  }

  /** @inheritdoc */
  async tagCommit(tag: string): Promise<string> {
    return this.find(tag).commit;
  }

  /** @inheritdoc */
  async readText(asset: ReleaseAsset): Promise<string> {
    this.fetched.push(asset.url);
    return this.content(asset);
  }

  /** @inheritdoc */
  async download(asset: ReleaseAsset, file: string): Promise<void> {
    this.fetched.push(asset.url);
    writeFileSync(file, this.content(asset));
  }

  /** A stored release by tag. */
  private find(tag: string): StoredRelease {
    const stored = this.stored.get(tag);
    if (stored === undefined) {
      throw new Error(`no fake release ${tag}`);
    }
    return stored;
  }

  /** An asset's content, from whichever release holds it. */
  private content(asset: ReleaseAsset): string {
    const [tag, name] = asset.url.replace("fake://", "").split("/");
    return this.find(tag ?? "").contents.get(name ?? "") ?? "";
  }
}

/** Builds a stored release from its options. */
function store(options: FakeReleaseOptions): StoredRelease {
  const contents = new Map(Object.entries(options.files));
  if (options.checksumFile !== undefined) {
    const listed =
      options.checksumFile === "true digests"
        ? Object.fromEntries(
            Object.entries(options.files).map(([name, text]) => [name, sha256(text)]),
          )
        : options.checksumFile;
    const lines = Object.entries(listed).map(([name, digest]) => `${digest}  ${name}`);
    contents.set(CHECKSUM_FILE_NAME, `${lines.join("\n")}\n`);
  }
  const assets = [...contents].map(([name, text]) => ({
    name,
    url: `fake://${options.tag}/${name}`,
    size: Buffer.byteLength(text),
    digest: options.assetDigests === false ? undefined : sha256(text),
  }));
  return { release: { tag: options.tag, assets }, commit: options.commit, contents };
}
