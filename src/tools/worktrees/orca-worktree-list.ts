import { z } from "zod";
import { fanOutTargetsFor } from "../../config/cli-processes.js";
import { MAX_TARGET_NAME_LENGTH } from "../../fleet/target.js";
import { callGated, type GatedOutcome } from "../../policy/access/gated-call.js";
import { fanOutGatedTask } from "../../policy/access/gated-fan-out.js";
import { MAX_CURSOR_LENGTH, readPageStart } from "../../policy/access/item-pages.js";
import {
  WORKTREE_PS_OPERATION,
  WORKTREE_PS_READ_LIMIT,
} from "../../policy/access/operations/worktree-ps.js";
import { resolveTargets } from "../../policy/access/target-resolution.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { type FittedPage, fitPage, pageFields } from "../_shared/result-pages.js";
import { shapingEachTarget } from "../_shared/target-shaping.js";
import { toolErrorFromRefusal } from "../_shared/tool-error.js";
import {
  type MatchingWorktrees,
  TargetListingSchema,
  toMatchingWorktrees,
  toTargetWorktrees,
  type WorktreeItem,
  WorktreeItemSchema,
} from "./worktree-items.js";

/** The `worktree ps` arguments: every row up to the read limit; the repository filter is ours. */
const PS_INPUT = { flags: { limit: String(WORKTREE_PS_READ_LIMIT) } };

/** The tool's name. */
export const ORCA_WORKTREE_LIST_TOOL_NAME = "orca_worktree_list";
/** The most worktrees one page holds. */
export const MAX_WORKTREES_PAGE_SIZE = 100;
/** Worktrees per page when the client does not say. */
export const DEFAULT_WORKTREES_PAGE_SIZE = 25;
/** The longest repository filter accepted. */
export const MAX_REPOSITORY_FILTER_LENGTH = 256;

const InputSchema = z.strictObject({
  target: z
    .string()
    .min(1)
    .max(MAX_TARGET_NAME_LENGTH)
    .optional()
    .describe("A target name from orca_targets. Omit to list the worktrees of every target."),
  repository: z
    .string()
    .min(1)
    .max(MAX_REPOSITORY_FILTER_LENGTH)
    .optional()
    .describe("Only worktrees of this repository: its exact name or its repoId."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_WORKTREES_PAGE_SIZE)
    .default(DEFAULT_WORKTREES_PAGE_SIZE)
    .describe("The most worktrees to return."),
  cursor: z
    .string()
    .max(MAX_CURSOR_LENGTH)
    .optional()
    .describe("The nextCursor of the previous page, with the same target and repository."),
});

const OutputSchema = z.object({
  worktrees: z.array(WorktreeItemSchema),
  targets: z
    .array(TargetListingSchema)
    .describe("Every target asked, whether it answered and whether its listing is complete."),
  nextCursor: z
    .string()
    .optional()
    .describe("Present when more worktrees remain: pass it as `cursor`."),
  omittedCount: z
    .number()
    .int()
    .optional()
    .describe("Worktrees skipped because each alone is larger than the server's output limit."),
});

type Input = z.infer<typeof InputSchema>;
type Output = z.infer<typeof OutputSchema>;

const DESCRIPTION = [
  "List the git worktrees Orca manages on one target, or on every target, with each worktree's branch, path, title, status,",
  "linked issue and pull request, and the coding agents working in it.",
  "Orca is a desktop app that runs coding agents (Claude Code, Codex, ...) in git worktrees; a target is one machine running Orca (see orca_targets).",
  "Filter by repository. Results are paged: pass nextCursor back as cursor.",
  "When every target is listed, a target that cannot answer is reported in `targets` and the others are still listed.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/**
 * `orca_worktree_list`: worktrees with their status and agents, from `orca worktree ps`.
 *
 * `worktree ps` rather than `worktree list`: one call carries each worktree's status, linked pull
 * request and agents, which `worktree list` does not have. `worktree ps` has no repository
 * filter, so the filter is applied here, over up to {@link WORKTREE_PS_READ_LIMIT} rows a target.
 */
export const ORCA_WORKTREE_LIST_TOOL = defineTool<Input, Output>({
  name: ORCA_WORKTREE_LIST_TOOL_NAME,
  title: "Orca worktrees",
  description: DESCRIPTION,
  input: InputSchema,
  output: OutputSchema,
  // Reads a fixed, operator-chosen set of paired machines: not an open world.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  handle: listWorktrees,
});

/** Lists one page of worktrees across the targets asked. */
async function listWorktrees(call: ToolCall<Input>): Promise<Output> {
  const { input, dependencies } = call;
  const query = {
    tool: ORCA_WORKTREE_LIST_TOOL_NAME,
    target: input.target ?? null,
    repository: input.repository ?? null,
  };
  const start = readPageStart(input.cursor, query);
  const outcomes = await readWorktrees(call);
  const perTarget = outcomes.map(toTargetWorktrees);
  const items = perTarget.flatMap((target) => target.items);
  const targets = perTarget.map((target) => target.listing);
  const render = (page: FittedPage<WorktreeItem>): Output => ({
    worktrees: [...page.items],
    targets,
    ...pageFields(page, query),
  });
  const limitBytes = dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES;
  return render(fitPage({ items, start, limit: input.limit, limitBytes, render }));
}

/**
 * Runs `worktree ps` on every target asked, as many at once as the server's Orca CLI processes can
 * start (`fanOutTargetsFor`), and shapes each target's answer in that target's own task, as soon as
 * it returns (`shapingEachTarget`). When the client named one target, a refusal is the tool's
 * error; across all targets, each refusal is reported with its target.
 */
async function readWorktrees(call: ToolCall<Input>): Promise<GatedOutcome<MatchingWorktrees>[]> {
  const { input, dependencies } = call;
  const targets = await resolveTargets(dependencies.targets, input.target);
  const timeoutMs = dependencies.env.ORCA_MCP_TARGET_TIMEOUT_MS;
  const concurrency = fanOutTargetsFor(dependencies.env.ORCA_MCP_CLI_PROCESSES, 1);
  const outcomes = await fanOutGatedTask(
    call.caller,
    { targets, timeoutMs, concurrency },
    shapingEachTarget(
      (caller, target) =>
        callGated(caller, { target, operation: WORKTREE_PS_OPERATION, input: PS_INPUT, timeoutMs }),
      (answer, target) => toMatchingWorktrees(answer, target, input.repository),
    ),
    WORKTREE_PS_OPERATION.address,
  );
  const [only] = outcomes;
  if (input.target !== undefined && only !== undefined && only.status !== "succeeded") {
    throw toolErrorFromRefusal(only);
  }
  return outcomes;
}
