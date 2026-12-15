/**
 * TEST SUPPORT ONLY: starts the harness's stub agents (`integration/agents/`) on the harness
 * server and waits until Orca lists them. The server's `claude` is the stub, so `--agent claude`
 * starts a stub; nothing here can reach a real agent or account.
 */
import { randomUUID } from "node:crypto";
import { waitFor } from "../_shared/wait-for.js";
import { OrcaCliHarnessError } from "../orca-cli.js";
import { type HarnessAnswer, onHarness, requireResult, resultOf } from "./harness-client.js";
import { rememberWorktree } from "./workspace-cleanup.js";

/** The agent id the stub answers to on the harness server. */
export const STUB_AGENT = "claude";
/** The harness's seeded git project on the server (`integration/server/entrypoint.sh`). */
export const HARNESS_PROJECT_PATH = "/home/orca/project";

/**
 * Prompt words the stubs act on (see `integration/agents/*.ts`). Put one anywhere in a prompt.
 * The terminal stub knows all but `abort`; the chat stub knows `permission`, `question`, `fail`
 * and `abort`.
 */
export const STUB_DIRECTIVES = {
  /** Ask for a tool permission and wait. Terminal: the next raw input answers it. */
  permission: "stub:permission",
  /** Ask the person a question and wait. Terminal: the next raw input answers it. */
  question: "stub:question",
  /** Terminal only: stay working until the next raw input. */
  busy: "stub:busy",
  /** End the turn as a failure: a hook `StopFailure`, or a chat error result (an API error). */
  fail: "stub:fail",
  /** Chat only: end the turn as a run cut short (`error_during_execution`, with its errors). */
  abort: "stub:abort",
  /** Terminal only: end the session and exit with status 0. */
  exit: "stub:exit",
  /** Terminal only: print the rest of the prompt on the screen as it is, unencoded. */
  show: "stub:show",
} as const;

/** Length of the random suffix that keeps each test's workspace names apart. */
const NAME_SUFFIX_LENGTH = 8;

/** A stub agent running in a terminal on the harness server. */
export interface TerminalStub {
  /** The terminal handle (`term_…`), which is also the agent row's `address`. */
  handle: string;
  orcaSessionId: string;
  worktreeId: string;
  paneKey: string;
}

/** A stub agent running as a chat on the harness server. */
export interface ChatStub {
  /** The chat's canonical id, also its `orcaSessionId`. */
  sessionId: string;
  worktreeId: string;
}

/** What `worktree create --agent` and `agent launch` return under `launch`. */
export interface LaunchResult {
  outcome:
    | { kind: "terminal"; handle: string; paneKey?: string }
    | { kind: "structured"; sessionId: string; handle: string; tabId?: string };
  worktreeId: string;
  receipt: { mode: string; preferred: string; reason: string; detail: string };
  prompt?: { delivery?: string; outcome: string; messageId?: string };
  operationId?: string;
}

/** One `agent list` row. */
export interface AgentRow {
  orcaSessionId: string | null;
  kind: "chat" | "terminal";
  agent: string;
  state: string;
  worktreeId: string;
  paneKey: string;
  lastAssistantMessage: string | null;
}

/**
 * The terminal status Orca read from the agent's own output (title and OSC 7501). Mail delivery
 * follows this, not the hook state: Orca holds mail while it is `blocked`.
 */
export interface ProgramStatus {
  state: "idle" | "working" | "blocked";
  kind?: "permission" | "question";
}

/** One agent row of `worktree ps`. */
export interface PsAgentRow {
  paneKey: string;
  address?: string;
  orcaSessionId?: string | null;
  state: string;
  agentType: string;
  programStatus?: ProgramStatus;
  mainAgent?: { state: string; outcome?: string; failure?: { error: string; message: string } };
}

/** The parts of `worktree ps` the helpers read. */
interface WorktreePsResult {
  worktrees: Array<{ worktreeId: string; agents: PsAgentRow[] }>;
}

/** How to start one stub agent in a new worktree. */
export interface StubLaunchOptions {
  /** A prefix for the worktree name; a random suffix keeps tests apart. */
  name: string;
  prompt?: string;
}

/**
 * A workspace name no other test uses.
 *
 * @param prefix - A short readable prefix.
 * @returns For example `mail-3f2a9c1d`.
 */
export function uniqueName(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, NAME_SUFFIX_LENGTH)}`;
}

/**
 * The id of the harness's seeded project, as `repo list` reports it.
 *
 * @returns The repo id, for `--repo id:<id>`.
 * @throws OrcaCliHarnessError when `repo list` fails or the project is not registered.
 */
export async function harnessRepoId(): Promise<string> {
  const listed = await resultOf<{ repos: Array<{ id: string; path: string }> }>(["repo", "list"]);
  const repo = listed.repos.find((entry) => entry.path === HARNESS_PROJECT_PATH);
  if (!repo) {
    throw new OrcaCliHarnessError(`the harness project ${HARNESS_PROJECT_PATH} is not registered`);
  }
  return repo.id;
}

/**
 * `worktree create` arguments the way the product will pass them: `--repo`, an explicit
 * `--setup` and `--no-parent`, plus the agent, its surface and prompt when given.
 *
 * @param repoId - From {@link harnessRepoId}.
 * @param name - The new worktree's name.
 * @param launch - The agent's surface and prompt; omit for a worktree with no agent.
 * @returns CLI arguments without `--environment` or `--json`.
 */
export function worktreeCreateArgs(
  repoId: string,
  name: string,
  launch?: { surface: "terminal" | "chat"; prompt?: string },
): string[] {
  const args = [
    "worktree",
    "create",
    `--repo=id:${repoId}`,
    `--name=${name}`,
    "--setup=skip",
    "--no-parent",
  ];
  if (!launch) {
    return args;
  }
  args.push(`--agent=${STUB_AGENT}`, `--surface=${launch.surface}`);
  return launch.prompt === undefined ? args : [...args, `--prompt=${launch.prompt}`];
}

/**
 * Creates a worktree with a stub agent in it, and remembers it for removal after the file.
 *
 * @param options - Name prefix and prompt.
 * @param surface - `terminal` or `chat`.
 * @returns The CLI answer, whose result carries `launch`.
 */
export async function createWorktreeWithStub(
  options: StubLaunchOptions,
  surface: "terminal" | "chat",
): Promise<HarnessAnswer<{ launch: LaunchResult }>> {
  const args = worktreeCreateArgs(await harnessRepoId(), uniqueName(options.name), {
    surface,
    prompt: options.prompt,
  });
  const answer = await onHarness<{ launch: LaunchResult }>(args);
  const worktreeId = answer.envelope.result?.launch.worktreeId;
  if (worktreeId !== undefined) {
    rememberWorktree(worktreeId);
  }
  return answer;
}

/**
 * Starts a terminal stub in a new worktree and waits until `worktree ps` lists it with its
 * terminal handle as `address` and an `orcaSessionId`, which Orca assigns after the stub's first
 * hook arrives.
 *
 * @param options - Name prefix and an optional launch prompt.
 * @returns The stub's handle, session id, worktree and pane.
 */
export async function launchTerminalStub(options: StubLaunchOptions): Promise<TerminalStub> {
  const { launch } = requireResult(await createWorktreeWithStub(options, "terminal"));
  if (launch.outcome.kind !== "terminal") {
    throw new Error(`expected a terminal launch, got ${launch.outcome.kind}`);
  }
  const handle = launch.outcome.handle;
  const row = await waitForTerminalAgentRow(handle);
  return {
    handle,
    orcaSessionId: row.orcaSessionId ?? "",
    worktreeId: launch.worktreeId,
    paneKey: row.paneKey,
  };
}

/**
 * Waits until `worktree ps` shows the agent in a terminal with a session id.
 *
 * @param handle - The terminal handle.
 * @returns The agent row.
 */
export function waitForTerminalAgentRow(handle: string): Promise<PsAgentRow> {
  return waitFor(
    async () => {
      const row = await findPsAgentRow((agent) => agent.address === handle);
      return row?.orcaSessionId ? row : undefined;
    },
    { waitingFor: `worktree ps to list the stub agent in ${handle} with a session id` },
  );
}

/**
 * Waits until `worktree ps` shows the terminal status Orca read from the stub's output. Wait for
 * `idle` before sending mail that must be delivered at once, and for `blocked` before mail that
 * must be held.
 *
 * @param handle - The stub's terminal handle.
 * @param state - The terminal status to wait for.
 * @returns The agent row.
 */
export function waitForProgramStatus(
  handle: string,
  state: ProgramStatus["state"],
): Promise<PsAgentRow> {
  return waitFor(
    async () => {
      const row = await findPsAgentRow((agent) => agent.address === handle);
      return row?.programStatus?.state === state ? row : undefined;
    },
    { waitingFor: `worktree ps to show ${handle} with terminal status ${state}` },
  );
}

/**
 * The first `worktree ps` agent row that matches.
 *
 * @param matches - Picks the row.
 * @returns The row, or `undefined` when none matches.
 */
export async function findPsAgentRow(
  matches: (row: PsAgentRow) => boolean,
): Promise<PsAgentRow | undefined> {
  const ps = await resultOf<WorktreePsResult>(["worktree", "ps"]);
  return ps.worktrees.flatMap((worktree) => worktree.agents).find(matches);
}

/**
 * Starts a chat stub in a new worktree and, when it was given a prompt, waits until `agent list`
 * shows that first turn finished. Without a prompt it returns at once.
 *
 * @param options - Name prefix and an optional first prompt.
 * @returns The chat's session id and worktree.
 */
export async function launchChatStub(options: StubLaunchOptions): Promise<ChatStub> {
  const { launch } = requireResult(await createWorktreeWithStub(options, "chat"));
  if (launch.outcome.kind !== "structured") {
    throw new Error(`expected a chat launch, got ${launch.outcome.kind}: ${launch.receipt.detail}`);
  }
  const sessionId = launch.outcome.sessionId;
  // `agent list` shows a chat only once it has had a turn, so there is nothing to wait for yet.
  if (options.prompt !== undefined) {
    await waitForAgentRow(sessionId, "done");
  }
  return { sessionId, worktreeId: launch.worktreeId };
}

/**
 * Waits until `agent list` has a row for the session, in the given state when one is named.
 *
 * @param orcaSessionId - The agent's session id.
 * @param state - The state to wait for, such as `done` or `waiting`; any state when omitted.
 * @returns The row.
 */
export function waitForAgentRow(orcaSessionId: string, state?: string): Promise<AgentRow> {
  return waitFor(
    async () => {
      const listed = await resultOf<{ agents: AgentRow[] }>(["agent", "list"]);
      const row = listed.agents.find((agent) => agent.orcaSessionId === orcaSessionId);
      return row && (state === undefined || row.state === state) ? row : undefined;
    },
    { waitingFor: `agent list to show ${orcaSessionId} in state ${state ?? "any"}` },
  );
}

/**
 * Closes a terminal; a stub in it ends its session and exits. Ignores a terminal already gone.
 *
 * @param handle - The terminal handle.
 */
export async function closeTerminal(handle: string): Promise<void> {
  await onHarness(["terminal", "close", `--terminal=${handle}`]);
}
