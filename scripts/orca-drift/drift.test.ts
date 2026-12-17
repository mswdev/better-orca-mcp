import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  CatalogDocument,
  CliCommandEntry,
  RpcCatalogDocument,
} from "../../src/catalog/catalog-entry.js";
import type { OrcaPin } from "../../src/config/orca-pin.js";
import type { Entries } from "../vendor-orca-client/entries.js";
import { fileFingerprint } from "../vendor-orca-client/watched-sources.js";
import { type DriftDependencies, type DriftOptions, runDrift } from "./drift.js";
import type {
  DriftScript,
  ScriptContext,
  ScriptResult,
  ScriptRunner,
} from "./regeneration/child-scripts.js";
import { FakeReleases, TARBALL_FILES } from "./test-fakes.js";
import { BUNDLE_FILE, CATALOG_FILES, ENTRIES_FILE, PIN_FILE, PREVIEW_FILES } from "./workspace.js";

const OLD_COMMIT = "e".repeat(40);
const NEW_COMMIT = "9".repeat(40);
const WATCHED = "src/cli/watched.ts";
const WATCHED_OLD = "export const LIMIT = 1;\n";
const WATCHED_NEW = "export const LIMIT = 2;\n";
const TARBALLS = { [TARBALL_FILES.x64]: "x64 tarball", [TARBALL_FILES.arm64]: "arm64 tarball" };

const PIN: OrcaPin = {
  version: "1.4.302",
  tag: "v1.4.302",
  commit: OLD_COMMIT,
  serverTarballs: {
    x64: { file: TARBALL_FILES.x64, sha256: "c".repeat(64) },
    arm64: { file: TARBALL_FILES.arm64, sha256: "d".repeat(64) },
  },
};

const ENTRIES: Entries = {
  bundled: [],
  typesOnly: [],
  watched: [
    {
      module: WATCHED,
      dependent: "src/backend/limit.ts",
      note: "the limit is copied",
      sha256: fileFingerprint(WATCHED_OLD),
    },
  ],
};

/** How each fake script ends. */
interface Behaviour {
  readonly source: boolean;
  readonly vendor: boolean;
  readonly catalog: boolean;
}

/** One script run the fake saw, with the copy's entry list as it was then. */
interface SeenRun {
  readonly script: DriftScript;
  readonly entries: string;
}

/** A committed catalog document, parsed afresh so a test can change it. */
function committedDocument<T>(file: string): T {
  const url = new URL(`../../src/catalog/generated/${file}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as T;
}

/** The committed CLI catalog, cut to its first two commands. */
function smallCliDocument(): CatalogDocument {
  const document = committedDocument<CatalogDocument>("orca-cli-catalog.json");
  document.cli.commands = document.cli.commands.slice(0, 2);
  return document;
}

/** The committed RPC catalog, cut to its first two methods. */
function smallRpcDocument(): RpcCatalogDocument {
  const document = committedDocument<RpcCatalogDocument>("orca-rpc-catalog.json");
  document.rpc.methods = document.rpc.methods.slice(0, 2);
  return document;
}

/** The new release's CLI catalog: the old one and one more command. */
function newCliDocument(): CatalogDocument {
  const document = smallCliDocument();
  const first = document.cli.commands[0] as CliCommandEntry;
  document.cli.commands.push({ ...first, name: "zz new", aliases: [] });
  return document;
}

/** A JSON file's text. */
function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Writes a file, creating its directories. */
function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A runner that plays the repository's scripts, writing what each would write. */
class FakeScripts implements ScriptRunner {
  /**
   * @param context - Where the bump runs the scripts.
   * @param behaviour - How each script ends.
   * @param seen - Every run, in order.
   */
  constructor(
    private readonly context: ScriptContext,
    private readonly behaviour: Behaviour,
    private readonly seen: SeenRun[],
  ) {}

  /** @inheritdoc */
  async run(script: DriftScript, args: readonly string[] = []): Promise<ScriptResult> {
    const entries = readFileSync(join(this.context.repository, ENTRIES_FILE), "utf8");
    const candidate = this.seen.some((run) => run.script === "vendor");
    this.seen.push({ script, entries });
    if (script === "fetch-source") {
      return this.fetchSource();
    }
    if (script === "vendor") {
      return this.vendor(candidate);
    }
    return script === "catalog" ? this.catalog() : this.preview(args[0] ?? "");
  }

  /** Writes the new release's watched file into the checkout. */
  private fetchSource(): ScriptResult {
    if (!this.behaviour.source) {
      return { ok: false, output: "fetch-orca-source: git fetch failed" };
    }
    write(this.context.orcaSource, WATCHED, WATCHED_NEW);
    return { ok: true, output: "" };
  }

  /** Writes a new bundle; a candidate run always gets this far. */
  private vendor(candidate: boolean): ScriptResult {
    if (!this.behaviour.vendor && !candidate) {
      return { ok: false, output: "vendor-orca-client: Orca files this server relies on changed" };
    }
    write(this.context.repository, BUNDLE_FILE, "new bundle");
    return { ok: true, output: "" };
  }

  /** Writes the new catalogs into the copy. */
  private catalog(): ScriptResult {
    if (!this.behaviour.catalog) {
      return { ok: false, output: "build-catalog: Orca's CLI reaches runtimes in new ways" };
    }
    write(this.context.repository, CATALOG_FILES.cli, jsonText(newCliDocument()));
    return { ok: true, output: "" };
  }

  /** Writes the previews where it is told. */
  private preview(directory: string): ScriptResult {
    write(directory, PREVIEW_FILES.cli, jsonText(newCliDocument()));
    const rpc = smallRpcDocument();
    write(directory, PREVIEW_FILES.rpc, jsonText(rpc));
    return { ok: true, output: "" };
  }
}

let folder: string;
let repository: string;
let parent: string;
let contexts: ScriptContext[];
let runs: SeenRun[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "drift-"));
  repository = join(folder, "repository");
  parent = join(folder, "temporary");
  mkdirSync(parent);
  write(repository, PIN_FILE, jsonText(PIN));
  for (const file of ["package.json", "package-lock.json", "tsconfig.json"]) {
    write(repository, file, "{}\n");
  }
  write(repository, ENTRIES_FILE, jsonText(ENTRIES));
  write(repository, CATALOG_FILES.cli, jsonText(smallCliDocument()));
  write(repository, CATALOG_FILES.rpc, jsonText(smallRpcDocument()));
  write(repository, BUNDLE_FILE, "old bundle");
  mkdirSync(join(repository, "node_modules"));
  contexts = [];
  runs = [];
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** Every file under a directory, by path, with its text. */
function snapshot(root: string, skip?: string): Map<string, string> {
  const files = new Map<string, string>();
  const visit = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (path === skip) {
        continue;
      }
      if (statSync(path).isDirectory()) {
        visit(path);
      } else {
        files.set(relative(root, path), readFileSync(path, "utf8"));
      }
    }
  };
  visit(root);
  return files;
}

/** The dependencies, with the fakes and the behaviour given. */
function dependencies(behaviour: Behaviour, releases?: FakeReleases): DriftDependencies {
  const classified = smallCliDocument().cli.commands;
  const methods = smallRpcDocument().rpc.methods;
  return {
    repositoryRoot: repository,
    temporaryParent: parent,
    releases: releases ?? latest({ checksumFile: "true digests" }),
    startScripts: (context) => {
      contexts.push(context);
      return new FakeScripts(context, behaviour, runs);
    },
    entries: ENTRIES,
    classification: {
      operations: [
        ...classified
          .flatMap((command) => [command.name, ...command.aliases])
          .map((name) => `cli:${name}`),
        "cli:agent-teams-tmux",
        "cli:mcp stdio-bridge",
        ...methods.map((method) => `rpc:${method.name}`),
      ],
      pendingMethods: [],
    },
    sourceCache: (pin) => join(folder, "cache", `orca-${pin.commit}`),
    machinePaths: [],
  };
}

/** A release source whose latest release is v1.4.312. */
function latest(options: { checksumFile?: Record<string, string> | "true digests" } = {}) {
  return new FakeReleases("v1.4.312", [
    { tag: "v1.4.312", commit: NEW_COMMIT, files: TARBALLS, ...options },
    { tag: "v1.4.302", commit: OLD_COMMIT, files: TARBALLS },
  ]);
}

const ALL_PASS: Behaviour = { source: true, vendor: true, catalog: true };
const DRY_RUN: DriftOptions = { dryRun: true, release: undefined };
const REAL_RUN: DriftOptions = { dryRun: false, release: undefined };

describe("runDrift", () => {
  it("stops, writing nothing, when the pin names Orca's latest release", async () => {
    const releases = new FakeReleases("v1.4.302", [
      { tag: "v1.4.302", commit: OLD_COMMIT, files: TARBALLS },
    ]);

    const outcome = await runDrift(REAL_RUN, dependencies(ALL_PASS, releases));

    expect(outcome).toEqual({ kind: "up-to-date", pinned: "v1.4.302", release: "v1.4.302" });
    expect(readdirSync(parent)).toEqual([]);
    expect(releases.fetched).toEqual([]);
  });

  it("leaves a pin that is ahead of the release named", async () => {
    const outcome = await runDrift(
      { dryRun: false, release: "1.4.300" },
      dependencies(
        ALL_PASS,
        new FakeReleases("v1.4.312", [{ tag: "v1.4.300", commit: OLD_COMMIT, files: TARBALLS }]),
      ),
    );

    expect(outcome).toEqual({ kind: "ahead", pinned: "v1.4.302", release: "v1.4.300" });
  });

  it("writes nothing outside its folder on a dry run, and keeps the folder", async () => {
    const before = snapshot(folder);

    const outcome = await runDrift(DRY_RUN, dependencies(ALL_PASS));

    expect(outcome.kind).toBe("bumped");
    const workspace = outcome.kind === "bumped" ? (outcome.workspace ?? "") : "";
    expect(dirname(workspace)).toBe(parent);
    expect(snapshot(folder, workspace)).toEqual(before);
    expect(contexts[0]?.orcaSource.startsWith(`${workspace}/`)).toBe(true);
    expect(contexts[0]?.temporary.startsWith(`${workspace}/`)).toBe(true);
    const copiedPin = JSON.parse(readFileSync(join(workspace, "repository", PIN_FILE), "utf8"));
    expect(copiedPin).toMatchObject({ version: "1.4.312", commit: NEW_COMMIT });
  });

  it("applies the pin and every regenerated output on a real run, and removes its folder", async () => {
    const outcome = await runDrift(REAL_RUN, dependencies(ALL_PASS));

    const pin = JSON.parse(readFileSync(join(repository, PIN_FILE), "utf8"));
    expect(pin).toMatchObject({ version: "1.4.312", tag: "v1.4.312", commit: NEW_COMMIT });
    expect(readFileSync(join(repository, BUNDLE_FILE), "utf8")).toBe("new bundle");
    expect(readFileSync(join(repository, CATALOG_FILES.cli), "utf8")).toContain('"zz new"');
    expect(readFileSync(join(repository, ENTRIES_FILE), "utf8")).toBe(jsonText(ENTRIES));
    expect(readdirSync(parent)).toEqual([]);
    expect(contexts[0]?.orcaSource).toBe(join(folder, "cache", `orca-${NEW_COMMIT}`));
    expect(outcome).toMatchObject({
      kind: "bumped",
      from: "v1.4.302",
      to: "v1.4.312",
      workspace: undefined,
    });
  });

  it("reports the new operation unclassified and the watched file that changed", async () => {
    const outcome = await runDrift(DRY_RUN, dependencies(ALL_PASS));

    const report = outcome.kind === "bumped" ? outcome.report : "";
    expect(report).toContain("### Unclassified operations (1)\n\n- `cli:zz new`");
    expect(report).toContain(`| \`${WATCHED}\` | \`src/backend/limit.ts\` | the limit is copied |`);
    expect(report).toContain("The bundle's bytes change.");
  });

  it("applies only the pin when the scripts refuse, and reports from the candidate and preview", async () => {
    const behaviour = { source: true, vendor: false, catalog: false };

    const outcome = await runDrift(REAL_RUN, dependencies(behaviour));

    expect(JSON.parse(readFileSync(join(repository, PIN_FILE), "utf8")).tag).toBe("v1.4.312");
    expect(readFileSync(join(repository, BUNDLE_FILE), "utf8")).toBe("old bundle");
    expect(readFileSync(join(repository, CATALOG_FILES.cli), "utf8")).not.toContain('"zz new"');
    const report = outcome.kind === "bumped" ? outcome.report : "";
    expect(report).toContain("These lists come from a preview");
    expect(report).toContain("- `cli:zz new`");
    expect(report).toContain("This comes from a candidate build");
    expect(runs.map((run) => run.script)).toEqual([
      "fetch-source",
      "vendor",
      "catalog",
      "vendor",
      "catalog-preview",
    ]);
  });

  it("records the new hashes in the copy for the candidate only, then puts the list back", async () => {
    await runDrift(DRY_RUN, dependencies({ source: true, vendor: false, catalog: true }));

    const [, first, , candidate] = runs;
    expect(first?.entries).toBe(jsonText(ENTRIES));
    expect(candidate?.entries).toContain(fileFingerprint(WATCHED_NEW));
    const workspace = dirname(contexts[0]?.repository ?? "");
    expect(readFileSync(join(workspace, "repository", ENTRIES_FILE), "utf8")).toBe(
      jsonText(ENTRIES),
    );
  });

  it("runs nothing else when Orca's source cannot be fetched, and says so", async () => {
    const outcome = await runDrift(REAL_RUN, dependencies({ ...ALL_PASS, source: false }));

    expect(runs.map((run) => run.script)).toEqual(["fetch-source"]);
    const report = outcome.kind === "bumped" ? outcome.report : "";
    expect(report).toContain("| Regenerate the vendored client | `npm run vendor` | not run |");
    expect(report).toContain("    fetch-orca-source: git fetch failed");
  });

  it("changes nothing when a tarball differs from its published checksum", async () => {
    const before = snapshot(repository);
    const wrong = { [TARBALL_FILES.x64]: "0".repeat(64), [TARBALL_FILES.arm64]: "0".repeat(64) };

    const running = runDrift(REAL_RUN, dependencies(ALL_PASS, latest({ checksumFile: wrong })));

    await expect(running).rejects.toThrow(/differs from the release's checksum file/);
    expect(snapshot(repository)).toEqual(before);
    expect(readdirSync(parent)).toEqual([]);
    expect(existsSync(join(folder, "cache"))).toBe(false);
  });

  it("bumps to the release named instead of the latest", async () => {
    const releases = new FakeReleases("v1.4.312", [
      { tag: "v1.4.310", commit: NEW_COMMIT, files: TARBALLS },
    ]);

    const outcome = await runDrift(
      { dryRun: true, release: "v1.4.310" },
      dependencies(ALL_PASS, releases),
    );

    expect(outcome).toMatchObject({ kind: "bumped", to: "v1.4.310" });
  });
});
