import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { REPOSITORY_ROOT } from "../../fetch-orca-source/orca-checkout.js";
import {
  childEnvironment,
  lastLines,
  NodeScriptRunner,
  SCRIPT_PATHS,
  type ScriptContext,
  scratchHome,
  scrubMachinePaths,
} from "./child-scripts.js";

const CONTEXT: ScriptContext = {
  repository: "/path/to/bump/repository",
  orcaSource: "/path/to/bump/orca-source",
  temporary: "/path/to/bump/tmp",
  machinePaths: [],
};
const FAKE_TOKEN = "fake-token-for-tests";

let folder: string | undefined;
afterEach(() => {
  delete process.env.GITHUB_TOKEN;
  if (folder !== undefined) {
    rmSync(folder, { recursive: true, force: true });
    folder = undefined;
  }
});

describe("childEnvironment", () => {
  it("passes the allow-listed variables and no token", () => {
    const source = {
      PATH: "/usr/bin",
      HOME: "/path/to/home",
      GITHUB_TOKEN: FAKE_TOKEN,
      GH_TOKEN: FAKE_TOKEN,
    };

    const environment = childEnvironment(source, CONTEXT);

    expect(environment.PATH).toBe("/usr/bin");
    expect(environment).not.toHaveProperty("GITHUB_TOKEN");
    expect(environment).not.toHaveProperty("GH_TOKEN");
  });

  it("names a scratch home in the bump's folder, never the caller's", () => {
    const source = {
      HOME: "/path/to/home",
      USERPROFILE: "C:\\path\\to\\home",
      HOMEDRIVE: "C:",
      HOMEPATH: "\\path\\to\\home",
      XDG_CONFIG_HOME: "/path/to/home/.config",
      APPDATA: "C:\\path\\to\\home\\AppData\\Roaming",
    };

    const environment = childEnvironment(source, CONTEXT);

    const home = scratchHome(CONTEXT);
    expect(home).toBe("/path/to/bump/tmp/home");
    expect(environment).toMatchObject({
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: home,
      APPDATA: home,
      LOCALAPPDATA: home,
    });
    expect(environment).not.toHaveProperty("HOMEDRIVE");
    expect(environment).not.toHaveProperty("HOMEPATH");
  });

  it("points every temporary-directory variable and the Orca checkout at the bump's own", () => {
    const environment = childEnvironment({ TMPDIR: "/tmp", TEMP: "C:\\Temp" }, CONTEXT);

    expect(environment).toMatchObject({
      TMPDIR: CONTEXT.temporary,
      TEMP: CONTEXT.temporary,
      TMP: CONTEXT.temporary,
      BETTER_ORCA_MCP_ORCA_SOURCE_DIR: CONTEXT.orcaSource,
    });
  });
});

describe("scrubMachinePaths", () => {
  it("replaces a path inside another whole, longest first", () => {
    const paths = [
      { path: "/path/to/home", placeholder: "~" },
      { path: "/path/to/home/cache/bump", placeholder: "<bump folder>" },
    ];

    const text = scrubMachinePaths("at /path/to/home/cache/bump/x and /path/to/home/y", paths);

    expect(text).toBe("at <bump folder>/x and ~/y");
  });

  it("ignores the root path, which would replace every slash", () => {
    expect(scrubMachinePaths("a/b", [{ path: "/", placeholder: "<root>" }])).toBe("a/b");
  });
});

describe("lastLines", () => {
  it("keeps the last lines, without trailing blank ones", () => {
    expect(lastLines("one\ntwo\r\nthree\n\n", 2)).toBe("two\nthree");
  });
});

/** A repository whose source-fetch script prints its environment and exits with its argument. */
function repositoryPrintingItsEnvironment(): ScriptContext {
  folder = mkdtempSync(join(tmpdir(), "child-scripts-"));
  const repository = join(folder, "repository");
  const script = join(repository, SCRIPT_PATHS["fetch-source"]);
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(
    script,
    "const { existsSync } = require('node:fs');\n" +
      "const home = process.env.HOME;\n" +
      "process.stdout.write(JSON.stringify({ names: Object.keys(process.env), tmp: process.env.TMPDIR, home, made: existsSync(home) }));\n" +
      "process.exitCode = Number(process.argv[2] ?? 0);\n",
  );
  // The runner loads tsx from the copy, as the bump's copy links node_modules to the repository's.
  symlinkSync(join(REPOSITORY_ROOT, "node_modules"), join(repository, "node_modules"));
  const temporary = join(folder, "tmp");
  mkdirSync(temporary);
  const machinePaths = [{ path: folder, placeholder: "<bump folder>" }];
  return { repository, orcaSource: join(folder, "orca"), temporary, machinePaths };
}

describe("NodeScriptRunner", () => {
  it("runs a script in the copy with no token, and replaces machine paths in its output", async () => {
    process.env.GITHUB_TOKEN = FAKE_TOKEN;
    const runner = new NodeScriptRunner(repositoryPrintingItsEnvironment());

    const result = await runner.run("fetch-source");

    expect(result.ok).toBe(true);
    const printed = JSON.parse(result.output) as {
      names: string[];
      tmp: string;
      home: string;
      made: boolean;
    };
    expect(printed.names).not.toContain("GITHUB_TOKEN");
    expect(printed.tmp).toBe("<bump folder>/tmp");
    expect(printed).toMatchObject({ home: "<bump folder>/tmp/home", made: true });
    expect(result.output).not.toContain(FAKE_TOKEN);
  });

  it("reports a script that fails, with its arguments passed", async () => {
    const runner = new NodeScriptRunner(repositoryPrintingItsEnvironment());

    const result = await runner.run("fetch-source", ["3"]);

    expect(result.ok).toBe(false);
  });
});
