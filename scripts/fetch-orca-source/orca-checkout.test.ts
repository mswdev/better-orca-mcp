import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrcaPin, type OrcaPin } from "../../src/config/orca-pin.js";
import { gitEnvironment } from "./git-environment.js";
import {
  type CacheLocation,
  checkoutDirectory,
  currentCacheLocation,
  defaultCheckoutDirectory,
  ensureOrcaCheckout,
  ensurePrivateParent,
  ORCA_SOURCE_DIR_ENV,
  REPOSITORY_ROOT,
  userCacheDirectory,
  verifyCheckout,
} from "./orca-checkout.js";

/** Placeholder home directories; nothing is created there. */
const POSIX_HOME = "/path/to/home";
const WINDOWS_HOME = "C:\\path\\to\\home";

/** Git settings for the throwaway repositories, independent of the machine's own config. */
const GIT_TEST_CONFIG = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "core.hooksPath=/dev/null",
];

/**
 * Runs git in a directory, with the same allow-listed environment as the helper: a `GIT_DIR` set
 * by `git rebase -x` or a hook must not send a fixture's commit to another repository.
 */
function git(directory: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", directory, ...GIT_TEST_CONFIG, ...args], {
    encoding: "utf8",
    env: gitEnvironment(),
  }).trim();
}

/** A new repository with one commit, and a pin naming that commit. */
function committedRepository(parent: string, name = "orca"): { directory: string; pin: OrcaPin } {
  const directory = join(parent, name);
  mkdirSync(directory);
  git(directory, ["init", "--quiet"]);
  writeFileSync(join(directory, "README.md"), `${name}\n`);
  git(directory, ["add", "README.md"]);
  git(directory, ["commit", "--quiet", "-m", "fixture"]);
  return { directory, pin: { ...loadOrcaPin(), commit: git(directory, ["rev-parse", "HEAD"]) } };
}

/** A cache location on a platform, with the given variables and a placeholder home. */
function locationOn(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv = {}): CacheLocation {
  const homeDirectory = platform === "win32" ? WINDOWS_HOME : POSIX_HOME;
  return { platform, environment, homeDirectory };
}

describe("userCacheDirectory", () => {
  it.each([
    ["darwin", {}, "/path/to/home/Library/Caches"],
    ["darwin", { XDG_CACHE_HOME: "/path/to/cache" }, "/path/to/home/Library/Caches"],
    ["linux", {}, "/path/to/home/.cache"],
    ["linux", { XDG_CACHE_HOME: " /path/to/cache " }, "/path/to/cache"],
    ["linux", { XDG_CACHE_HOME: "relative/cache" }, "/path/to/home/.cache"],
    ["linux", { XDG_CACHE_HOME: "  " }, "/path/to/home/.cache"],
    ["freebsd", { XDG_CACHE_HOME: "/path/to/cache" }, "/path/to/cache"],
    ["win32", {}, "C:\\path\\to\\home\\AppData\\Local"],
    ["win32", { LOCALAPPDATA: "D:\\path\\to\\local" }, "D:\\path\\to\\local"],
    ["win32", { LOCALAPPDATA: "relative\\local" }, "C:\\path\\to\\home\\AppData\\Local"],
    ["win32", { XDG_CACHE_HOME: "D:\\path\\to\\cache" }, "C:\\path\\to\\home\\AppData\\Local"],
  ] as const)("on %s with %j is %s", (platform, environment, expected) => {
    const location = locationOn(platform, environment);

    const directory = userCacheDirectory(location);

    expect(directory).toBe(expected);
  });
});

describe("defaultCheckoutDirectory", () => {
  const pin = loadOrcaPin();

  it("is in the user's cache directory and named after the pinned commit", () => {
    const location = locationOn("linux");

    const directory = defaultCheckoutDirectory(pin, location);

    expect(directory).toBe(`/path/to/home/.cache/better-orca-mcp/orca-${pin.commit}`);
  });

  it("follows Windows path rules on Windows", () => {
    const location = locationOn("win32");

    const directory = defaultCheckoutDirectory(pin, location);

    const expected = win32.join(WINDOWS_HOME, "AppData", "Local", "better-orca-mcp");
    expect(directory).toBe(`${expected}\\orca-${pin.commit}`);
  });

  it("uses this process's own cache location by default, never the temp directory", () => {
    const directory = defaultCheckoutDirectory(pin);

    expect(directory).toBe(defaultCheckoutDirectory(pin, currentCacheLocation()));
    expect(directory.startsWith(join(tmpdir(), "better-orca-mcp"))).toBe(false);
  });
});

describe("checkoutDirectory", () => {
  const pin = loadOrcaPin();

  it("uses the default when the variable is unset or blank", () => {
    const defaultDirectory = defaultCheckoutDirectory(pin, {
      ...currentCacheLocation(),
      environment: {},
    });

    expect(checkoutDirectory(pin, {})).toBe(defaultDirectory);
    expect(checkoutDirectory(pin, { [ORCA_SOURCE_DIR_ENV]: "  " })).toBe(defaultDirectory);
  });

  it("finds the default cache from the variables it is given", () => {
    const environment = { XDG_CACHE_HOME: "/path/to/cache", LOCALAPPDATA: "D:\\path\\to\\local" };

    const directory = checkoutDirectory(pin, environment);

    expect(directory).toBe(
      defaultCheckoutDirectory(pin, { ...currentCacheLocation(), environment }),
    );
  });

  it("uses the configured directory, trimmed", () => {
    const configured = join(tmpdir(), "orca-source");

    const directory = checkoutDirectory(pin, { [ORCA_SOURCE_DIR_ENV]: ` ${configured} ` });

    expect(directory).toBe(configured);
  });

  it("refuses this repository and anything inside it", () => {
    const inside = { [ORCA_SOURCE_DIR_ENV]: join(REPOSITORY_ROOT, "orca") };
    const root = { [ORCA_SOURCE_DIR_ENV]: REPOSITORY_ROOT };

    expect(() => checkoutDirectory(pin, inside)).toThrow(/outside this repository/);
    expect(() => checkoutDirectory(pin, root)).toThrow(/outside this repository/);
  });

  it("accepts a sibling whose name starts with the repository's", () => {
    const sibling = `${REPOSITORY_ROOT}-orca`;

    expect(checkoutDirectory(pin, { [ORCA_SOURCE_DIR_ENV]: sibling })).toBe(sibling);
  });
});

describe("ensurePrivateParent", () => {
  let parent: string;

  beforeEach(() => {
    parent = realpathSync(mkdtempSync(join(tmpdir(), "orca-checkout-test-")));
  });

  afterEach(() => {
    rmSync(parent, { recursive: true, force: true });
  });

  it("creates a missing parent that only this user can use", () => {
    const checkout = join(parent, "cache", "orca");

    ensurePrivateParent(checkout);

    expect(statSync(join(parent, "cache")).mode & 0o777).toBe(0o700);
  });

  it("accepts an existing parent owned by this user that others cannot write to", () => {
    chmodSync(parent, 0o755);

    expect(() => ensurePrivateParent(join(parent, "orca"))).not.toThrow();
  });

  it("refuses a parent that the group or others can write to", () => {
    const shared = join(parent, "shared");
    mkdirSync(shared);
    chmodSync(shared, 0o777);

    expect(() => ensurePrivateParent(join(shared, "orca"))).toThrow(/owned by this user/);
  });

  it("refuses a parent that is a symlink", () => {
    const real = join(parent, "real");
    mkdirSync(real);
    symlinkSync(real, join(parent, "link"));

    expect(() => ensurePrivateParent(join(parent, "link", "orca"))).toThrow(/owned by this user/);
  });
});

describe("verifyCheckout", () => {
  let parent: string;

  beforeEach(() => {
    parent = realpathSync(mkdtempSync(join(tmpdir(), "orca-checkout-test-")));
  });

  afterEach(() => {
    rmSync(parent, { recursive: true, force: true });
  });

  it("accepts a clean checkout of the pinned commit", async () => {
    const { directory, pin } = committedRepository(parent);

    await expect(verifyCheckout(directory, pin)).resolves.toBeUndefined();
  });

  it("refuses a checkout at another commit", async () => {
    const { directory, pin } = committedRepository(parent);
    const otherPin = { ...pin, commit: "0".repeat(pin.commit.length) };

    await expect(verifyCheckout(directory, otherPin)).rejects.toThrow(/at another commit/);
  });

  it("refuses untracked files and local changes", async () => {
    const { directory, pin } = committedRepository(parent);
    writeFileSync(join(directory, "extra.txt"), "untracked\n");

    await expect(verifyCheckout(directory, pin)).rejects.toThrow(/local changes/);
  });

  it("refuses a directory inside a checkout", async () => {
    const { directory, pin } = committedRepository(parent);
    const nested = join(directory, "nested");
    mkdirSync(nested);

    await expect(verifyCheckout(nested, pin)).rejects.toThrow(/not the root/);
  });

  it("names only the git subcommand when git fails", async () => {
    const pin = loadOrcaPin();

    await expect(verifyCheckout(parent, pin)).rejects.toThrow(
      /^git rev-parse failed in the Orca source directory\.$/,
    );
  });
});

describe("with git's repository variables naming another repository", () => {
  let parent: string;

  beforeEach(() => {
    parent = realpathSync(mkdtempSync(join(tmpdir(), "orca-checkout-test-")));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(parent, { recursive: true, force: true });
  });

  it("commits fixtures in and verifies the named checkout, and leaves the other untouched", async () => {
    const other = committedRepository(parent, "other");
    const otherIndex = readFileSync(join(other.directory, ".git", "index"));
    vi.stubEnv("GIT_DIR", join(other.directory, ".git"));
    vi.stubEnv("GIT_WORK_TREE", other.directory);
    vi.stubEnv("GIT_INDEX_FILE", join(other.directory, ".git", "index"));

    const { directory, pin } = committedRepository(parent);

    await expect(verifyCheckout(directory, pin)).resolves.toBeUndefined();
    await expect(verifyCheckout(directory, other.pin)).rejects.toThrow(/at another commit/);
    vi.unstubAllEnvs();
    expect(git(other.directory, ["rev-list", "--all"])).toBe(other.pin.commit);
    expect(git(other.directory, ["status", "--porcelain", "--untracked-files=all"])).toBe("");
    expect(readFileSync(join(other.directory, ".git", "index"))).toEqual(otherIndex);
    expect(git(directory, ["rev-parse", "HEAD"])).toBe(pin.commit);
  });
});

describe("ensureOrcaCheckout", () => {
  let parent: string;

  beforeEach(() => {
    parent = realpathSync(mkdtempSync(join(tmpdir(), "orca-checkout-test-")));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(parent, { recursive: true, force: true });
  });

  it("verifies and returns an existing checkout without fetching", async () => {
    const { directory, pin } = committedRepository(parent);
    vi.stubEnv(ORCA_SOURCE_DIR_ENV, directory);

    await expect(ensureOrcaCheckout(pin)).resolves.toBe(directory);
  });

  it("refuses a checkout whose parent others can write to, before reading it", async () => {
    const { directory, pin } = committedRepository(parent);
    chmodSync(parent, 0o777);
    vi.stubEnv(ORCA_SOURCE_DIR_ENV, directory);

    await expect(ensureOrcaCheckout(pin)).rejects.toThrow(/owned by this user/);
  });

  it("refuses an existing directory that is not the pinned checkout", async () => {
    const { directory, pin } = committedRepository(parent);
    writeFileSync(join(directory, "extra.txt"), "untracked\n");
    vi.stubEnv(ORCA_SOURCE_DIR_ENV, directory);

    await expect(ensureOrcaCheckout(pin)).rejects.toThrow(/local changes/);
  });
});
