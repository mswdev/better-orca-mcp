/**
 * Orca's releases, read from the GitHub REST API of `stablyai/orca`. Everything the bump needs from
 * the network passes through {@link ReleaseSource}, so the tests use a fake and never reach GitHub.
 *
 * Only public data is read. A token, when one is given, only raises GitHub's rate limit for the API
 * calls; it is never sent with a download, whose address redirects to another host.
 */
import { createWriteStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { z } from "zod";
import { sha256OfAssetDigest } from "./checksums.js";
import { versionOfTag } from "./pin.js";

/** Orca's repository on GitHub. */
export const ORCA_REPOSITORY = "stablyai/orca";
/** GitHub's REST API. */
const API_ROOT = "https://api.github.com";
/** The REST API version these calls are written against. */
const API_VERSION = "2022-11-28";
/** A generic client name: GitHub asks API clients for one, and it names no person. */
const USER_AGENT = "better-orca-mcp-orca-drift";
/** An annotated tag can point at another tag; more levels than this is not a release tag. */
const MAX_TAG_LEVELS = 4;
/** The largest text asset read into memory (Orca's checksum file is a few hundred bytes). */
const MAX_TEXT_ASSET_BYTES = 64 * 1024;

/** One file attached to a release. */
export interface ReleaseAsset {
  readonly name: string;
  /** Where the file is downloaded from. */
  readonly url: string;
  /** Its size in bytes, as GitHub records it. */
  readonly size: number;
  /** GitHub's SHA-256 of the file, when it records one. */
  readonly digest: string | undefined;
}

/** One Orca release. */
export interface OrcaRelease {
  /** The release tag, such as `v1.4.312`. */
  readonly tag: string;
  readonly assets: readonly ReleaseAsset[];
}

/** Everything the bump reads from the network. */
export interface ReleaseSource {
  /** Orca's latest release: the newest that is neither a draft nor a pre-release. */
  latestRelease(): Promise<OrcaRelease>;
  /** The release with this tag; refused when it is a draft or a pre-release. */
  release(tag: string): Promise<OrcaRelease>;
  /** The commit the tag points to (`<tag>^{commit}`). */
  tagCommit(tag: string): Promise<string>;
  /** A small text asset, such as the checksum file. */
  readText(asset: ReleaseAsset): Promise<string>;
  /** Downloads an asset to a file and checks its size. */
  download(asset: ReleaseAsset, file: string): Promise<void>;
}

/** The fields of a release this module reads. */
const ReleaseSchema = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(
    z.object({
      name: z.string(),
      browser_download_url: z.url(),
      size: z.number().int().nonnegative(),
      digest: z.string().nullish(),
    }),
  ),
});

/** A git reference or tag object's target. */
const TargetSchema = z.object({
  object: z.object({ type: z.string(), sha: z.string().regex(/^[0-9a-f]{40}$/) }),
});

/** What {@link GitHubReleases} is built with. */
export interface GitHubReleasesOptions {
  /** The fetch function: the global one, or a fake in tests. */
  readonly fetch: typeof fetch;
  /** A GitHub token for the API calls only; optional. */
  readonly token?: string | undefined;
}

/** {@link ReleaseSource} over GitHub's REST API. */
export class GitHubReleases implements ReleaseSource {
  /**
   * @param options - The fetch function and an optional token.
   */
  constructor(private readonly options: GitHubReleasesOptions) {}

  /** @inheritdoc */
  async latestRelease(): Promise<OrcaRelease> {
    return toRelease(await this.getJson(`/repos/${ORCA_REPOSITORY}/releases/latest`));
  }

  /** @inheritdoc */
  async release(tag: string): Promise<OrcaRelease> {
    versionOfTag(tag);
    return toRelease(await this.getJson(`/repos/${ORCA_REPOSITORY}/releases/tags/${tag}`));
  }

  /** @inheritdoc */
  async tagCommit(tag: string): Promise<string> {
    versionOfTag(tag);
    let target = TargetSchema.parse(
      await this.getJson(`/repos/${ORCA_REPOSITORY}/git/ref/tags/${tag}`),
    ).object;
    for (let level = 0; target.type === "tag" && level < MAX_TAG_LEVELS; level += 1) {
      const path = `/repos/${ORCA_REPOSITORY}/git/tags/${target.sha}`;
      target = TargetSchema.parse(await this.getJson(path)).object;
    }
    if (target.type !== "commit") {
      throw new Error(`Orca's tag ${tag} does not lead to a commit.`);
    }
    return target.sha;
  }

  /** @inheritdoc */
  async readText(asset: ReleaseAsset): Promise<string> {
    if (asset.size > MAX_TEXT_ASSET_BYTES) {
      throw new Error(`${asset.name} is larger than a checksum file can be.`);
    }
    return (await this.getAsset(asset)).text();
  }

  /** @inheritdoc */
  async download(asset: ReleaseAsset, file: string): Promise<void> {
    const body = (await this.getAsset(asset)).body;
    if (body === null) {
      throw new Error(`GitHub sent no content for ${asset.name}.`);
    }
    await pipeline(Readable.fromWeb(body as ReadableStream), createWriteStream(file));
    if (statSync(file).size !== asset.size) {
      throw new Error(`${asset.name} downloaded with a size other than the release records.`);
    }
  }

  /** GETs an API path and returns its JSON. */
  private async getJson(path: string): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": USER_AGENT,
    };
    if (this.options.token) {
      headers.Authorization = `Bearer ${this.options.token}`;
    }
    const response = await this.options.fetch(`${API_ROOT}${path}`, { headers });
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} for ${path}.`);
    }
    return response.json();
  }

  /** GETs an asset, with no token. */
  private async getAsset(asset: ReleaseAsset): Promise<Response> {
    const response = await this.options.fetch(asset.url, { headers: { "User-Agent": USER_AGENT } });
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} for ${asset.name}.`);
    }
    return response;
  }
}

/**
 * Reads a release from the API's JSON and refuses a draft or a pre-release.
 *
 * @param json - The API's answer for one release.
 * @returns The release.
 * @throws Error when it is a draft or a pre-release, or its tag is not a release version.
 */
export function toRelease(json: unknown): OrcaRelease {
  const release = ReleaseSchema.parse(json);
  if (release.draft || release.prerelease) {
    throw new Error(`Orca's ${release.tag_name} is a draft or a pre-release, not a release.`);
  }
  versionOfTag(release.tag_name);
  return {
    tag: release.tag_name,
    assets: release.assets.map((asset) => ({
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
      digest: sha256OfAssetDigest(asset.digest),
    })),
  };
}
