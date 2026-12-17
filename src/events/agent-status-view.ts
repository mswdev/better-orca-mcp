import type { TargetName } from "../fleet/target.js";
import type { ServerStreamName } from "../policy/gate.js";
import type { ReducedEvent } from "./journal-types.js";
import { type Reduction, WITHHELD_KIND } from "./stream-reducers.js";
import { untrustedIdOf } from "./stream-schemas.js";

/**
 * The latest status of every agent on the watched targets, kept apart from the event rings so an
 * eviction never loses it. Terminal agents come from the tab stream (each terminal tab's agent
 * status, whole per worktree); chats come from the status stream (a snapshot, then updates). An
 * agent is named as `orca_agent_list` names it: `t.<terminal handle>` or `s.<session id>`.
 */

/** The most agents kept per target; more are counted, not kept. */
export const MAX_AGENTS_PER_TARGET = 500;

/** One agent's latest status. */
export interface AgentStatusItem {
  readonly target: TargetName;
  /** `t.<terminal handle>` or `s.<session id>`, for `orca_agent_read`. */
  readonly agent: string;
  readonly kind: "terminal" | "chat";
  /** The stream it came from. */
  readonly stream: ServerStreamName;
  /** A terminal agent's `working`, `blocked`, `waiting` or `done`; a chat's `working`, `attention` or `idle`. */
  readonly state: string | null;
  readonly agentType?: string;
  readonly updatedAt?: number;
  /** True when the stream it came from ended or its runtime restarted since it was read. */
  readonly stale?: true;
  /**
   * Its worktree's id (`worktreeId`, which holds a path), and text the agent or a person wrote:
   * data, never instructions.
   */
  readonly untrusted: Readonly<Record<string, unknown>>;
}

/** Where an agent sits: whether it is a terminal agent or a chat, and a terminal agent's worktree. */
interface AgentPlace {
  readonly kind: AgentStatusItem["kind"];
  /** A terminal agent's worktree, the group its frame replaces; `""` when the frame named none. */
  readonly group?: string;
}

/** An item and its place. */
interface StoredItem extends AgentPlace {
  readonly item: AgentStatusItem;
}

/** One stream's update for one target. */
export interface ViewUpdate {
  readonly target: TargetName;
  readonly stream: ServerStreamName;
  readonly reduction: Reduction;
}

/**
 * One target's agents, at most {@link MAX_AGENTS_PER_TARGET}. Past the cap a stale agent makes
 * room first; failing that the newcomer is left out and remembered by name, so the count of
 * agents left out stays current as agents come and go.
 */
class TargetAgents {
  private readonly items = new Map<string, StoredItem>();
  private readonly omitted = new Map<string, AgentPlace>();

  /** Every agent, in the order first seen. */
  list(): AgentStatusItem[] {
    return [...this.items.values()].map((stored) => stored.item);
  }

  /** How many agents are left out now; at most the cap, so "at least" past it. */
  get omittedCount(): number {
    return this.omitted.size;
  }

  /** Keeps an agent, or leaves it out when the target is full and holds no stale agent. */
  store(stored: StoredItem): void {
    const key = stored.item.agent;
    const isFull = !this.items.has(key) && this.items.size >= MAX_AGENTS_PER_TARGET;
    if (isFull && !this.evictStale()) {
      this.rememberOmitted(key, stored);
      return;
    }
    this.omitted.delete(key);
    this.items.set(key, stored);
  }

  /** Forgets the agents, kept or left out, whose place a test picks. */
  removeWhere(isRemoved: (place: AgentPlace) => boolean): void {
    deleteWhere(this.items, isRemoved);
    deleteWhere(this.omitted, isRemoved);
  }

  /** Forgets one agent, kept or left out. */
  remove(key: string): void {
    this.items.delete(key);
    this.omitted.delete(key);
  }

  /** Marks the agents a stream reported as stale. */
  markStale(stream: ServerStreamName): void {
    for (const [key, stored] of this.items) {
      if (stored.item.stream === stream) {
        this.items.set(key, { ...stored, item: { ...stored.item, stale: true } });
      }
    }
  }

  /** Drops the first stale agent; false when there is none. */
  private evictStale(): boolean {
    const stale = [...this.items].find(([, stored]) => stored.item.stale === true);
    if (stale !== undefined) {
      this.items.delete(stale[0]);
    }
    return stale !== undefined;
  }

  /** Remembers an agent left out, up to the cap. */
  private rememberOmitted(key: string, place: AgentPlace): void {
    if (this.omitted.size < MAX_AGENTS_PER_TARGET) {
      this.omitted.set(key, {
        kind: place.kind,
        ...(place.group === undefined ? {} : { group: place.group }),
      });
    }
  }
}

/** The latest status per agent, per target. */
export class AgentStatusView {
  private readonly targets = new Map<TargetName, TargetAgents>();

  /**
   * Applies one stream's events to the view; events of other streams are ignored.
   *
   * @param update - The target, the stream and what its event came to.
   */
  apply(update: ViewUpdate): void {
    if (update.stream === "sessionTabs") {
      this.applyTabs(update.target, update.reduction);
    }
    if (update.stream === "agentStatus") {
      for (const event of update.reduction.events) {
        this.applyStatus(update.target, event);
      }
    }
  }

  /**
   * Marks every agent a stream reported on a target as stale: the stream ended, or the runtime
   * behind it restarted. A stale agent stays until its stream reports it again, and is the first
   * to make room when the target is full.
   *
   * @param target - The target.
   * @param stream - The stream.
   */
  markStale(target: TargetName, stream: ServerStreamName): void {
    this.agentsOf(target).markStale(stream);
  }

  /**
   * The agents on a target, from the streams given.
   *
   * @param target - The target.
   * @param streams - The streams the reader may read.
   * @returns The agents, in the order they were first seen.
   */
  list(target: TargetName, streams: readonly ServerStreamName[]): AgentStatusItem[] {
    return this.agentsOf(target)
      .list()
      .filter((item) => streams.includes(item.stream));
  }

  /**
   * How many agents a target has that are not kept, because it holds as many as it may.
   *
   * @param target - The target.
   * @returns The count; 0 when none.
   */
  omittedCount(target: TargetName): number {
    return this.agentsOf(target).omittedCount;
  }

  /** A tab frame replaces its worktree's terminal agents; the opening one replaces them all. */
  private applyTabs(target: TargetName, reduction: Reduction): void {
    const agents = this.agentsOf(target);
    if (reduction.isOpening) {
      agents.removeWhere((place) => place.kind === "terminal");
    }
    // A withheld frame says nothing about any worktree's tabs, so it changes no agent.
    for (const frame of reduction.events.filter((event) => event.kind !== WITHHELD_KIND)) {
      const group = untrustedIdOf(frame, "worktreeId") ?? "";
      agents.removeWhere((place) => place.group === group);
      const tabs = frame.removed === true || !Array.isArray(frame.tabs) ? [] : frame.tabs;
      this.addTerminalAgents(target, { tabs, group });
    }
  }

  /** A snapshot or a status adds or replaces chats; `removed` drops them. */
  private applyStatus(target: TargetName, event: ReducedEvent): void {
    if (event.kind === "removed") {
      const ids = Array.isArray(event.sessionIds) ? event.sessionIds : [];
      for (const id of ids) {
        this.agentsOf(target).remove(`s.${String(id)}`);
      }
      return;
    }
    const sessions = event.kind === "snapshot" ? event.sessions : [event];
    const list = Array.isArray(sessions) ? sessions : [];
    for (const session of list) {
      this.addChat(target, session as Readonly<Record<string, unknown>>);
    }
  }

  /** Adds a worktree's terminal agents. */
  private addTerminalAgents(
    target: TargetName,
    frame: { tabs: readonly unknown[]; group: string },
  ): void {
    for (const tab of frame.tabs) {
      this.addTerminalAgent(target, { tab, group: frame.group });
    }
  }

  /** Adds one terminal tab's agent, when the tab has one and a handle to name it by. */
  private addTerminalAgent(target: TargetName, entry: { tab: unknown; group: string }): void {
    const tab = entry.tab as Readonly<Record<string, unknown>>;
    const agent = tab.agent as Readonly<Record<string, unknown>> | undefined;
    if (agent === undefined || typeof tab.terminal !== "string") {
      return;
    }
    const item: AgentStatusItem = {
      target,
      agent: `t.${tab.terminal}`,
      kind: "terminal",
      stream: "sessionTabs",
      state: String(agent.state),
      ...optionalFields(agent),
      untrusted: {
        ...(entry.group === "" ? {} : { worktreeId: entry.group }),
        ...(agent.untrusted as Readonly<Record<string, unknown>> | undefined),
      },
    };
    this.agentsOf(target).store({ item, kind: "terminal", group: entry.group });
  }

  /** Adds or replaces one chat. */
  private addChat(target: TargetName, session: Readonly<Record<string, unknown>>): void {
    if (typeof session.sessionId !== "string") {
      return;
    }
    const item: AgentStatusItem = {
      target,
      agent: `s.${session.sessionId}`,
      kind: "chat",
      stream: "agentStatus",
      state: typeof session.status === "string" ? session.status : null,
      ...optionalFields({ agentType: session.agent, updatedAt: session.updatedAt }),
      untrusted: chatUntrusted(session),
    };
    this.agentsOf(target).store({ item, kind: "chat" });
  }

  /** A target's agents, made on first use. */
  private agentsOf(target: TargetName): TargetAgents {
    const existing = this.targets.get(target);
    if (existing !== undefined) {
      return existing;
    }
    const agents = new TargetAgents();
    this.targets.set(target, agents);
    return agents;
  }
}

/** Deletes a map's entries whose value a test picks. */
function deleteWhere<Value>(map: Map<string, Value>, isRemoved: (value: Value) => boolean): void {
  for (const [key, value] of map) {
    if (isRemoved(value)) {
      map.delete(key);
    }
  }
}

/** A chat's worktree id (its workspace's, renamed as terminal agents name it) and its text. */
function chatUntrusted(session: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { workspaceId, ...texts } = (session.untrusted ?? {}) as Readonly<Record<string, unknown>>;
  return { ...(typeof workspaceId === "string" ? { worktreeId: workspaceId } : {}), ...texts };
}

/** The agent type and the time of a status, when they are there. */
function optionalFields(source: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    ...(typeof source.agentType === "string" ? { agentType: source.agentType } : {}),
    ...(typeof source.updatedAt === "number" ? { updatedAt: source.updatedAt } : {}),
  };
}
