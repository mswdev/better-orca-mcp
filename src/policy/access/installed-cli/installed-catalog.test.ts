import { describe, expect, it } from "vitest";
import type { CliVersionReading } from "../../../backend/cli/cli-version.js";
import type { AgentContextReading } from "../../../catalog/installed/agent-context.js";
import { recordedAgentContext } from "../../../test-support/installed-cli.js";
import {
  INSTALLED_LIST_BUSY_RETRY_MS,
  INSTALLED_LIST_MAX_AGE_MS,
  INSTALLED_LIST_RETRY_MS,
  InstalledCatalogCache,
  installedCatalogReader,
} from "./installed-catalog.js";

/** Sources the test drives by hand: a version, a list, a clock, and the reads they made. */
class FakeSources {
  version: CliVersionReading = { status: "found", version: "1.4.302" };
  reading: AgentContextReading = { status: "read", context: recordedAgentContext() };
  time = 1_000;
  listReads = 0;
  /** When set, a list read waits for this before it answers. */
  gate: Promise<void> | undefined;

  readonly readVersion = async (): Promise<CliVersionReading> => this.version;

  readonly readList = async (): Promise<AgentContextReading> => {
    this.listReads += 1;
    await this.gate;
    return this.reading;
  };

  readonly now = () => this.time;
}

/** A cache over fake sources. */
function cacheWith(sources = new FakeSources()) {
  return { cache: new InstalledCatalogCache(sources), sources };
}

describe("InstalledCatalogCache", () => {
  it("reads nothing until it is asked", () => {
    const { sources } = cacheWith();

    expect(sources.listReads).toBe(0);
  });

  it("makes one read for many readers that ask at once", async () => {
    const { cache, sources } = cacheWith();
    const opener: { open?: () => void } = {};
    sources.gate = new Promise<void>((resolve) => {
      opener.open = resolve;
    });

    const views = Array.from({ length: 20 }, () => cache.read());
    await new Promise((resolve) => setImmediate(resolve));
    opener.open?.();
    const settled = await Promise.all(views);

    expect(sources.listReads).toBe(1);
    expect(new Set(settled).size).toBe(1);
    expect(settled[0]).toMatchObject({ compared: true, cliVersion: "1.4.302", snapshot: 1 });
  });

  it("keeps a list while the version reads the same and it is younger than its age", async () => {
    const { cache, sources } = cacheWith();
    await cache.read();

    sources.time += INSTALLED_LIST_MAX_AGE_MS - 1;
    const view = await cache.read();

    expect(sources.listReads).toBe(1);
    expect(view.snapshot).toBe(1);
  });

  it("reads again when the CLI's version changes", async () => {
    const { cache, sources } = cacheWith();
    await cache.read();

    sources.version = { status: "found", version: "1.4.303" };
    const view = await cache.read();

    expect(sources.listReads).toBe(2);
    expect(view).toMatchObject({ snapshot: 2, cliVersion: "1.4.303" });
  });

  it("reads again once the list is as old as its age", async () => {
    const { cache, sources } = cacheWith();
    await cache.read();

    sources.time += INSTALLED_LIST_MAX_AGE_MS;
    await cache.read();

    expect(sources.listReads).toBe(2);
  });

  it("keeps a failure for its shorter time, so readers do not each wait out a timeout", async () => {
    const { cache, sources } = cacheWith();
    sources.reading = { status: "failed", problem: "timed_out" };
    const first = await cache.read();

    sources.time += INSTALLED_LIST_RETRY_MS - 1;
    await cache.read();
    sources.time += 1;
    await cache.read();

    expect(first).toEqual({
      compared: false,
      problem: "timed_out",
      snapshot: 1,
      cliVersion: "1.4.302",
    });
    expect(sources.listReads).toBe(2);
  });

  it("keeps a run that found no process slot for a short time only", async () => {
    const { cache, sources } = cacheWith();
    sources.reading = { status: "failed", problem: "not_started" };
    await cache.read();

    await cache.read();
    const readsWhileKept = sources.listReads;
    sources.time += INSTALLED_LIST_BUSY_RETRY_MS;
    await cache.read();

    expect([readsWhileKept, sources.listReads]).toEqual([1, 2]);
  });

  it("states no release when the CLI reported none", async () => {
    const { cache, sources } = cacheWith();
    sources.version = { status: "unreadable" };

    const view = await cache.read();

    expect(view.cliVersion).toBeUndefined();
    expect(view.compared).toBe(true);
  });
});

describe("installedCatalogReader", () => {
  it("reads through the process-wide probes: a CLI path that does not exist is no CLI", async () => {
    // Nothing exists at this path, so no program runs: each spawn itself fails.
    const read = installedCatalogReader("/path/to/missing-orca-for-installed-list");

    const view = await read();
    const again = await installedCatalogReader("/path/to/missing-orca-for-installed-list")();

    expect(view).toMatchObject({ compared: false, problem: "no_cli" });
    expect(again).toBe(view);
  });
});
