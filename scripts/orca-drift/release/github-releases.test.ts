import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GitHubReleases,
  ORCA_REPOSITORY,
  type ReleaseAsset,
  toRelease,
} from "./github-releases.js";

const API = `https://api.github.com/repos/${ORCA_REPOSITORY}`;
const TAG_OBJECT = "1".repeat(40);
const COMMIT = "2".repeat(40);
const DIGEST = "3".repeat(64);
const FAKE_TOKEN = "fake-token-for-tests";

/** One request the fake fetch saw. */
interface SeenRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
}

/** A fetch that answers from a table of URLs, and remembers what it was asked. */
function fakeFetch(answers: Record<string, () => Response>) {
  const seen: SeenRequest[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const answer = answers[url];
    return answer === undefined ? new Response("not found", { status: 404 }) : answer();
  };
  return { fetch: fetch as typeof globalThis.fetch, seen };
}

/** A JSON answer. */
function json(value: unknown): () => Response {
  return () => Response.json(value);
}

/** A release as GitHub's API gives it. */
function apiRelease(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: "v1.4.312",
    draft: false,
    prerelease: false,
    assets: [
      {
        name: "orca-server-linux-x64.tar.gz",
        browser_download_url: "https://github.com/x/orca-server-linux-x64.tar.gz",
        size: 3,
        digest: `sha256:${DIGEST}`,
      },
    ],
    ...overrides,
  };
}

/** An asset served at a fake address. */
function asset(size: number): ReleaseAsset {
  return { name: "file.tar.gz", url: "https://example.com/file.tar.gz", size, digest: undefined };
}

let directory: string | undefined;
afterEach(() => {
  if (directory !== undefined) {
    rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  }
});

describe("toRelease", () => {
  it("keeps the tag and each asset's name, address, size and digest", () => {
    const release = toRelease(apiRelease());

    expect(release).toEqual({
      tag: "v1.4.312",
      assets: [
        {
          name: "orca-server-linux-x64.tar.gz",
          url: "https://github.com/x/orca-server-linux-x64.tar.gz",
          size: 3,
          digest: DIGEST,
        },
      ],
    });
  });

  it.each([{ prerelease: true }, { draft: true }])("refuses a release with %o", (flags) => {
    expect(() => toRelease(apiRelease(flags))).toThrow(/a draft or a pre-release/);
  });

  it("refuses a tag that is not a release version", () => {
    expect(() => toRelease(apiRelease({ tag_name: "nightly" }))).toThrow(/not a release tag/);
  });
});

describe("GitHubReleases", () => {
  it("reads the latest release, with the token and GitHub's API headers", async () => {
    const { fetch, seen } = fakeFetch({ [`${API}/releases/latest`]: json(apiRelease()) });
    const releases = new GitHubReleases({ fetch, token: FAKE_TOKEN });

    const release = await releases.latestRelease();

    expect(release.tag).toBe("v1.4.312");
    expect(seen[0]?.headers).toMatchObject({
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${FAKE_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
    });
  });

  it("sends no Authorization header without a token", async () => {
    const { fetch, seen } = fakeFetch({ [`${API}/releases/latest`]: json(apiRelease()) });

    await new GitHubReleases({ fetch }).latestRelease();

    expect(seen[0]?.headers).not.toHaveProperty("Authorization");
  });

  it("reads a release by its tag", async () => {
    const { fetch } = fakeFetch({ [`${API}/releases/tags/v1.4.312`]: json(apiRelease()) });

    const release = await new GitHubReleases({ fetch }).release("v1.4.312");

    expect(release.tag).toBe("v1.4.312");
  });

  it("refuses to build an address from a tag that is not a release version", async () => {
    const { fetch, seen } = fakeFetch({});

    await expect(new GitHubReleases({ fetch }).release("../../x")).rejects.toThrow(/not a release/);
    expect(seen).toEqual([]);
  });

  it("names the status GitHub answered with", async () => {
    const { fetch } = fakeFetch({});

    await expect(new GitHubReleases({ fetch }).latestRelease()).rejects.toThrow(
      "GitHub answered 404 for /repos/stablyai/orca/releases/latest.",
    );
  });

  it("follows an annotated tag to its commit", async () => {
    const { fetch } = fakeFetch({
      [`${API}/git/ref/tags/v1.4.312`]: json({ object: { type: "tag", sha: TAG_OBJECT } }),
      [`${API}/git/tags/${TAG_OBJECT}`]: json({ object: { type: "commit", sha: COMMIT } }),
    });

    const commit = await new GitHubReleases({ fetch }).tagCommit("v1.4.312");

    expect(commit).toBe(COMMIT);
  });

  it("takes a lightweight tag's commit directly", async () => {
    const { fetch } = fakeFetch({
      [`${API}/git/ref/tags/v1.4.312`]: json({ object: { type: "commit", sha: COMMIT } }),
    });

    expect(await new GitHubReleases({ fetch }).tagCommit("v1.4.312")).toBe(COMMIT);
  });

  it("refuses a tag that leads to something other than a commit", async () => {
    const { fetch } = fakeFetch({
      [`${API}/git/ref/tags/v1.4.312`]: json({ object: { type: "tree", sha: COMMIT } }),
    });

    await expect(new GitHubReleases({ fetch }).tagCommit("v1.4.312")).rejects.toThrow(
      /does not lead to a commit/,
    );
  });

  it("downloads an asset without the token", async () => {
    directory = mkdtempSync(join(tmpdir(), "releases-"));
    const file = join(directory, "file.tar.gz");
    const { fetch, seen } = fakeFetch({
      "https://example.com/file.tar.gz": () => new Response("abc"),
    });

    await new GitHubReleases({ fetch, token: FAKE_TOKEN }).download(asset(3), file);

    expect(readFileSync(file, "utf8")).toBe("abc");
    expect(seen[0]?.headers).not.toHaveProperty("Authorization");
  });

  it("refuses a download whose size differs from the release's record", async () => {
    directory = mkdtempSync(join(tmpdir(), "releases-"));
    const { fetch } = fakeFetch({ "https://example.com/file.tar.gz": () => new Response("abcd") });

    const downloading = new GitHubReleases({ fetch }).download(asset(3), join(directory, "f"));

    await expect(downloading).rejects.toThrow(/size other than the release records/);
  });

  it("refuses a download GitHub answers with an error", async () => {
    directory = mkdtempSync(join(tmpdir(), "releases-"));
    const { fetch } = fakeFetch({});

    const downloading = new GitHubReleases({ fetch }).download(asset(3), join(directory, "f"));

    await expect(downloading).rejects.toThrow("GitHub answered 404 for file.tar.gz.");
  });

  it("refuses a download with no content", async () => {
    directory = mkdtempSync(join(tmpdir(), "releases-"));
    const { fetch } = fakeFetch({
      "https://example.com/file.tar.gz": () => new Response(null, { status: 200 }),
    });

    const downloading = new GitHubReleases({ fetch }).download(asset(3), join(directory, "f"));

    await expect(downloading).rejects.toThrow(/no content/);
  });

  it("reads a small text asset", async () => {
    const { fetch } = fakeFetch({ "https://example.com/file.tar.gz": () => new Response("sums") });

    expect(await new GitHubReleases({ fetch }).readText(asset(4))).toBe("sums");
  });

  it("refuses to read a large asset as text", async () => {
    const { fetch, seen } = fakeFetch({});

    await expect(new GitHubReleases({ fetch }).readText(asset(1024 * 1024))).rejects.toThrow(
      /larger than a checksum file/,
    );
    expect(seen).toEqual([]);
  });
});
