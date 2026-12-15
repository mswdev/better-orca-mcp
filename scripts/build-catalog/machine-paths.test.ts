import { describe, expect, it } from "vitest";
import { assertNoMachinePaths, listMachinePaths, ORCA_PLACEHOLDER_PATHS } from "./machine-paths.js";

/** Obviously fake machine details. */
const MACHINE = {
  paths: ["/srv/builder/home", "/tmp/builder", "/srv/builder/orca-checkout"],
  userName: "builder",
};

describe("assertNoMachinePaths", () => {
  it("accepts text with no paths at all", () => {
    expect(() => assertNoMachinePaths('{"name":"worktree list"}', MACHINE)).not.toThrow();
  });

  it("accepts Orca's two placeholder paths exactly", () => {
    const text = ORCA_PLACEHOLDER_PATHS.map((path) => `--path ${path}`).join(" ");

    expect(() => assertNoMachinePaths(text, MACHINE)).not.toThrow();
  });

  it("refuses a home-directory path that is not on the allow-list", () => {
    const text = "orca search kernel --path /Users/someone/orca";

    expect(() => assertNoMachinePaths(text, MACHINE)).toThrow(/home-directory path/);
  });

  it("refuses a placeholder user with another directory", () => {
    expect(() => assertNoMachinePaths("--path /home/me/other", MACHINE)).toThrow(
      /home-directory path/,
    );
  });

  it("accepts a shared temporary root, but not a path under it from this machine", () => {
    const linux = { ...MACHINE, paths: [...MACHINE.paths, "/tmp"] };

    expect(() => assertNoMachinePaths("so /tmp and /private/tmp match", linux)).not.toThrow();
    expect(() => assertNoMachinePaths("/tmp/builder/orca", linux)).toThrow(
      /path from this machine/,
    );
  });

  it("refuses one of this machine's paths", () => {
    const text = "/srv/builder/orca-checkout/src/cli/specs/core.ts";

    expect(() => assertNoMachinePaths(text, MACHINE)).toThrow(/path from this machine/);
  });

  it("refuses the user name as a path segment", () => {
    expect(() => assertNoMachinePaths("C:\\builder\\orca", MACHINE)).toThrow(/user name/);
    expect(() => assertNoMachinePaths("/var/builder/orca", MACHINE)).toThrow(/user name/);
  });

  it("does not quote what it found", () => {
    expect(() => assertNoMachinePaths("/Users/secret-name/x", MACHINE)).toThrow(
      /^(?!.*secret-name)/,
    );
  });
});

describe("listMachinePaths, with the checkout in the user's cache directory", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const noLinks = (path: string) => path;

  it.each([
    ["the default cache under the home directory", "/srv/builder/home/.cache"],
    ["a cache directory a variable moves under a shared temporary root", "/tmp/cache-of-builder"],
    ["a cache directory a variable moves elsewhere", "/var/cache/builder-cache"],
  ])("refuses the checkout's paths with %s", (_name, cache) => {
    const checkout = `${cache}/better-orca-mcp/orca-${commit}`;
    const directories = {
      home: "/srv/builder/home",
      temporary: "/tmp",
      checkout,
      repository: "/srv/repo",
    };
    const machine = { paths: listMachinePaths(directories, noLinks), userName: "" };

    expect(() => assertNoMachinePaths(`${checkout}/src/cli/specs/core.ts`, machine)).toThrow(
      /path from this machine/,
    );
    expect(() => assertNoMachinePaths("so /tmp matches", machine)).not.toThrow();
  });

  it("lists each directory and its resolved form once", () => {
    const directories = {
      home: "/srv/builder/home",
      temporary: "/var/folders/xy/T",
      checkout: "/srv/builder/home/Library/Caches/better-orca-mcp/orca-x",
      repository: "/srv/repo",
    };
    const resolveLinks = (path: string) => (path.startsWith("/var/") ? `/private${path}` : path);

    expect(listMachinePaths(directories, resolveLinks)).toEqual([
      "/srv/builder/home",
      "/var/folders/xy/T",
      "/srv/builder/home/Library/Caches/better-orca-mcp/orca-x",
      "/srv/repo",
      "/private/var/folders/xy/T",
    ]);
  });
});
