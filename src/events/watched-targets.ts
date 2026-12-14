import type { PairedTarget, TargetName } from "../fleet/target.js";
import { SERVER_STREAM_NAMES, type ServerStreamName } from "../policy/gate.js";
import type { StreamState } from "./journal-types.js";
import { StreamWatch, type StreamWatchContext } from "./stream-watch.js";

/**
 * The paired targets the journal watches. Nothing is watched at start-up: a read that names a
 * target starts watching it, and it stays watched until shutdown. Their number is capped; a
 * target past the cap is refused. Watching a target opens every stream of the fixed table on it.
 */

/** Said of a target past the watched-target cap. */
export const WATCH_LIMIT_MESSAGE =
  "The server already watches as many targets as ORCA_MCP_EVENTS_MAX_TARGETS allows; this target is not watched.";

/** What watching one target works with: everything a stream's watch needs but the target. */
export type TargetWatchContext = Omit<StreamWatchContext, "target">;

/** Every stream of the fixed table on one paired target. */
export class TargetWatch {
  private readonly streams: ReadonlyMap<ServerStreamName, StreamWatch>;

  /**
   * @param context - What each stream's watch works with.
   * @param target - The paired target.
   */
  constructor(context: TargetWatchContext, target: PairedTarget) {
    const streamContext = { ...context, target };
    this.streams = new Map(
      SERVER_STREAM_NAMES.map((name) => [name, new StreamWatch(streamContext, name)]),
    );
  }

  /**
   * Opens every stream that is due (never opened, or ended and due for a retry), and waits for
   * the openings another read started. A stream that is live, refused or not yet due is left
   * alone, so a read of a watched target whose streams are live calls nothing.
   *
   * @param now - Milliseconds since the epoch.
   */
  async openDue(now: number): Promise<void> {
    const watches = [...this.streams.values()];
    const waited = watches.filter((watch) => watch.isOpening || watch.isDue(now));
    await Promise.all(waited.map((watch) => watch.open()));
  }

  /**
   * One stream's state.
   *
   * @param stream - The stream.
   * @returns Its state.
   */
  state(stream: ServerStreamName): StreamState {
    return (this.streams.get(stream) as StreamWatch).report();
  }

  /** Closes every stream. */
  async close(): Promise<void> {
    await Promise.all([...this.streams.values()].map((watch) => watch.close()));
  }
}

/** The watched targets, capped, each started once however many reads ask at the same time. */
export class WatchedTargets {
  private readonly watches = new Map<TargetName, Promise<TargetWatch>>();
  private isClosed = false;

  /**
   * @param context - What each stream's watch works with.
   */
  constructor(private readonly context: TargetWatchContext) {}

  /**
   * Starts watching a target, or finds it already watched, and opens its streams that are due.
   *
   * @param target - A paired target the caller may read.
   * @returns The target's watch, or `undefined` when the cap is reached or the journal closed.
   */
  async watch(target: PairedTarget): Promise<TargetWatch | undefined> {
    const existing = this.watches.get(target.name);
    if (existing !== undefined) {
      const watch = await existing;
      await watch.openDue(this.context.clock());
      return watch;
    }
    if (this.isClosed || this.watches.size >= this.context.settings.maxTargets) {
      return undefined;
    }
    const started = this.start(target);
    this.watches.set(target.name, started);
    return started;
  }

  /**
   * Whether a target is watched.
   *
   * @param name - The target's name.
   * @returns True once a read started watching it.
   */
  isWatched(name: TargetName): boolean {
    return this.watches.has(name);
  }

  /** Closes every watched target's streams; nothing is watched or opened after. */
  async closeAll(): Promise<void> {
    this.isClosed = true;
    const watches = await Promise.all(this.watches.values());
    await Promise.all(watches.map((watch) => watch.close()));
  }

  /** Makes a target's watch and opens its streams. */
  private async start(target: PairedTarget): Promise<TargetWatch> {
    const watch = new TargetWatch(this.context, target);
    await watch.openDue(this.context.clock());
    return watch;
  }
}
