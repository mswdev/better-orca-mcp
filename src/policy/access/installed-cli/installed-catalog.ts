/**
 * The installed Orca CLI's command list, read once in a while and kept, for `orca_search`,
 * `orca_describe`, `orca://doctor` and the operator `doctor` command. It is not a call through the
 * policy gate: it names no target and reaches no runtime (see `backend/cli/machine/agent-context-probe.ts`
 * for why that is safe). Nothing the gate decides on reads it.
 *
 * When it is read: on the first need by one of those readers, never at startup, one read at a time
 * for the whole process (a reader that asks while one runs shares it).
 *
 * How long it is kept: a list until the installed CLI's version changes (the version probe's
 * reading, itself kept five minutes) or {@link INSTALLED_LIST_MAX_AGE_MS} passes; a failure for
 * {@link INSTALLED_LIST_RETRY_MS}, so readers do not each wait out a timeout while the CLI is
 * missing; a run that never started (no process slot came in time) for
 * {@link INSTALLED_LIST_BUSY_RETRY_MS}, so searches on a busy server do not each wait for a slot.
 */

import { resolveCliExecutable } from "../../../backend/cli/cli-executable.js";
import { type CliVersionReading, sharedCliVersionProbe } from "../../../backend/cli/cli-version.js";
import { sharedAgentContextProbe } from "../../../backend/cli/machine/agent-context-probe.js";
import { type CliCatalog, getCliCatalog } from "../../../catalog/cli-catalog.js";
import type { AgentContextReading } from "../../../catalog/installed/agent-context.js";
import { buildInstalledView, type InstalledCatalogView } from "./installed-view.js";

/**
 * How long a list is kept while the CLI's version reads the same: thirty minutes. Orca updates in
 * place and every release changes its version, which the version probe notices within five
 * minutes; this age bounds what a change that keeps the version (a local build, or a CLI whose
 * version cannot be read) can hide, at the cost of one half-megabyte read per half hour of use.
 */
export const INSTALLED_LIST_MAX_AGE_MS = 30 * 60 * 1000;
/** How long a failed reading is kept: five minutes, as a failed version reading is. */
export const INSTALLED_LIST_RETRY_MS = 5 * 60 * 1000;
/**
 * How long a run that found no free process slot is kept: thirty seconds. The pool was busy, not
 * the CLI broken, so the list is asked for again soon; but each ask waits up to the run's whole
 * time for a slot, so not on every search.
 */
export const INSTALLED_LIST_BUSY_RETRY_MS = 30 * 1000;

/** Reads the installed CLI's list as shown; never rejects. */
export type InstalledCatalogReader = () => Promise<InstalledCatalogView>;

/** Where a cache reads from; injected so tests start no process. */
export interface InstalledCatalogSources {
  /** The CLI's version, from the process-wide version probe. */
  readonly readVersion: () => Promise<CliVersionReading>;
  /** One run of `agent-context --json`. */
  readonly readList: () => Promise<AgentContextReading>;
  /** The current time in milliseconds. */
  readonly now: () => number;
}

/** A view and when it stops being used. */
interface KeptView {
  readonly view: InstalledCatalogView;
  /** The version reading it was taken under. */
  readonly versionKey: string;
  readonly expiresAt: number;
}

/** One key per version reading: a release, `unreadable` or `not_found`. */
function versionKeyOf(reading: CliVersionReading): string {
  return reading.status === "found" ? `found:${reading.version}` : reading.status;
}

/** Keeps one CLI's list, reading it again when the CLI's version changes or the list ages. */
export class InstalledCatalogCache {
  private kept: KeptView | undefined;
  private loading: Promise<InstalledCatalogView> | undefined;
  private snapshots = 0;

  /**
   * @param sources - The version, the list and a clock.
   * @param catalog - The pinned catalog the list is compared with; the checked-in one by default.
   */
  constructor(
    private readonly sources: InstalledCatalogSources,
    private readonly catalog: CliCatalog = getCliCatalog(),
  ) {}

  /**
   * The kept view while it holds, else a new reading shared with every reader that asks meanwhile.
   *
   * @returns The view. Never rejects.
   */
  async read(): Promise<InstalledCatalogView> {
    const version = await this.sources.readVersion();
    const kept = this.kept;
    const isCurrent = kept?.versionKey === versionKeyOf(version);
    if (kept !== undefined && isCurrent && this.sources.now() < kept.expiresAt) {
      return kept.view;
    }
    this.loading ??= this.load(version).finally(() => {
      this.loading = undefined;
    });
    return await this.loading;
  }

  /** Reads the list once, builds its view and keeps it as long as its outcome allows. */
  private async load(version: CliVersionReading): Promise<InstalledCatalogView> {
    const startedAt = this.sources.now();
    const reading = await this.sources.readList();
    this.snapshots += 1;
    const cliVersion = version.status === "found" ? { cliVersion: version.version } : {};
    const stamp = { snapshot: this.snapshots, ...cliVersion };
    const view = buildInstalledView(reading, stamp, this.catalog);
    const expiresAt = startedAt + keepingTimeOf(reading);
    this.kept = { view, versionKey: versionKeyOf(version), expiresAt };
    return view;
  }
}

/** How long a reading is kept: a list longest, a busy pool shortest. */
function keepingTimeOf(reading: AgentContextReading): number {
  if (reading.status === "read") {
    return INSTALLED_LIST_MAX_AGE_MS;
  }
  return reading.problem === "not_started" ? INSTALLED_LIST_BUSY_RETRY_MS : INSTALLED_LIST_RETRY_MS;
}

/** One cache per CLI executable, for the whole process. */
const sharedCaches = new Map<string, InstalledCatalogCache>();

/**
 * The process-wide reader of the configured CLI's list, so every reader (each MCP request, the
 * `doctor` command) shares one cache and one read at a time.
 *
 * @param cliPath - `ORCA_CLI_PATH`, or `undefined` for the CLI on `PATH`.
 * @returns A reader that shares the process-wide cache.
 */
export function installedCatalogReader(cliPath: string | undefined): InstalledCatalogReader {
  const executable = resolveCliExecutable(cliPath);
  const cache =
    sharedCaches.get(executable) ??
    new InstalledCatalogCache({
      readVersion: () => sharedCliVersionProbe(cliPath).read(),
      readList: () => sharedAgentContextProbe(cliPath).read(),
      now: Date.now,
    });
  sharedCaches.set(executable, cache);
  return () => cache.read();
}
