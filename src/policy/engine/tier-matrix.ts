import type { OperationClass } from "../../catalog/operation.js";
import type { Tier, TransportMode } from "../tier.js";

/**
 * What the tier matrix says about one tier, class and transport mode.
 * - `allow`: runs.
 * - `confirm`: runs only after a human confirms it in the client.
 * - `tier`, `self_over_http`, `unclassified`: refused, for that reason.
 */
export type MatrixRule = "allow" | "confirm" | "tier" | "self_over_http" | "unclassified";

/** A column of the matrix: an operation class, or no class at all. */
export type MatrixColumn = OperationClass | "unclassified";

/** One tier's row: a rule per class. No class at all is never merely confirmed. */
type TierRow = Readonly<Record<OperationClass, MatrixRule>> & {
  readonly unclassified: Exclude<MatrixRule, "confirm">;
};

/** One transport mode's matrix: every tier against every column. */
type ModeMatrix = Readonly<Record<Tier, TierRow>>;

const A = "allow";
const C = "confirm";
const T = "tier";
const S = "self_over_http";
const U = "unclassified";

/**
 * The tier matrix. Read across: what a tier may run, by class.
 *
 * - `observe`: `read` only.
 * - `message`: `read` and `message`.
 * - `full-confirm`: everything except `self`; `destructive` needs a human to confirm.
 * - `full`: everything; `self` only over stdio.
 * - `self` over HTTP is refused in every tier, because in a container it would act on the server's
 *   own pairing and profile stores or start processes beside it.
 * - An unclassified operation runs only in `full` (default deny).
 */
// biome-ignore format: aligned so the matrix reads as a table
export const TIER_MATRIX: Readonly<Record<TransportMode, ModeMatrix>> = {
  stdio: {
    observe:        { read: A, message: T, write: T, exec: T, destructive: T, admin: T, self: T, unclassified: U },
    message:        { read: A, message: A, write: T, exec: T, destructive: T, admin: T, self: T, unclassified: U },
    "full-confirm": { read: A, message: A, write: A, exec: A, destructive: C, admin: A, self: T, unclassified: U },
    full:           { read: A, message: A, write: A, exec: A, destructive: A, admin: A, self: A, unclassified: A },
  },
  http: {
    observe:        { read: A, message: T, write: T, exec: T, destructive: T, admin: T, self: S, unclassified: U },
    message:        { read: A, message: A, write: T, exec: T, destructive: T, admin: T, self: S, unclassified: U },
    "full-confirm": { read: A, message: A, write: A, exec: A, destructive: C, admin: A, self: S, unclassified: U },
    full:           { read: A, message: A, write: A, exec: A, destructive: A, admin: A, self: S, unclassified: A },
  },
};

/**
 * The only class the matrix ever confirms: `full-confirm` asks a human before `destructive`
 * operations and no others. A test keeps every `confirm` cell in this column.
 */
export const CONFIRMED_CLASS: OperationClass = "destructive";

/**
 * The lowest tier that may run each column over stdio, for denial messages. A test keeps it equal
 * to {@link TIER_MATRIX}.
 */
export const LOWEST_TIER_FOR_COLUMN: Readonly<Record<MatrixColumn, Tier>> = {
  read: "observe",
  message: "message",
  write: "full-confirm",
  exec: "full-confirm",
  destructive: "full-confirm",
  admin: "full-confirm",
  self: "full",
  unclassified: "full",
};
