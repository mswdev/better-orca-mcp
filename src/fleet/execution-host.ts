/**
 * An execution host is where a command runs inside the chosen target's Orca runtime: the
 * runtime's own machine (`local`) or one of the SSH targets that runtime has saved (`ssh`). It can
 * never name another runtime. Orca's `--host` also accepts `runtime:<environment-id>` and bare host
 * names, which may resolve to a paired server; neither can be expressed here, so choosing the
 * runtime stays with the target alone.
 *
 * SSH targets that Orca owns are refused too (see {@link OWNED_SSH_TARGET_ID_PREFIXES}).
 *
 * Orca reference (pinned commit): `parseExecutionHostId`, `toSshExecutionHostId` and the owned
 * target prefixes in `src/shared/execution-host/execution-host.ts`, `parseHostFlag` in
 * `src/cli/hosts/execution-host-flag.ts`.
 */

/** The `--host` value for the runtime's own machine. */
export const LOCAL_EXECUTION_HOST_FLAG = "local";
/** Prefix of an SSH execution host id in Orca's `--host` syntax. */
export const SSH_EXECUTION_HOST_PREFIX = "ssh:";
/** Longest accepted SSH target id. Orca's generated ids are under 60 characters. */
export const MAX_SSH_TARGET_ID_LENGTH = 128;

/**
 * Id prefixes of SSH targets that Orca owns as plumbing rather than as hosts a user picks:
 * `runtime-ssh-` for an on-demand VM's target (replaced on every provision) and `machine-` for a
 * machine provider's. Orca hides them from its own host pickers, and its comment on
 * `isOwnedSshTargetId` warns that dialing one directly disposes its owner's session, so they are
 * refused here, in any letter case. This can be relaxed if a real use appears.
 *
 * Orca reference (pinned commit): `RUNTIME_OWNED_SSH_TARGET_ID_PREFIX`,
 * `MACHINE_SSH_TARGET_ID_PREFIX` and `isOwnedSshTargetId` in
 * `src/shared/execution-host/execution-host.ts`.
 */
export const OWNED_SSH_TARGET_ID_PREFIXES = ["runtime-ssh-", "machine-"] as const;

/** The owned prefixes as an error message lists them: `"runtime-ssh-…", "machine-…"`. */
const OWNED_PREFIXES_TEXT = OWNED_SSH_TARGET_ID_PREFIXES.map((prefix) => `"${prefix}…"`).join(", ");

/**
 * Letters, digits, `.`, `_` and `-`, starting with a letter or digit. This covers the SSH target
 * ids Orca generates for added and imported targets at the pinned commit (`ssh-<ms>-<base36>`).
 * It excludes everything Orca would read as another form: `:` (a `runtime:` prefix), `%` (Orca
 * percent-decodes the id), `|` (Orca's host-identity delimiter), quotes (Orca strips wrapping
 * quotes), whitespace (Orca trims) and a leading `-` (a flag).
 */
const SSH_TARGET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The target runtime's own machine. */
export interface LocalExecutionHost {
  readonly kind: "local";
}

/** An SSH target saved in the target runtime (`orca host list`), by its Orca id. */
export interface SshExecutionHost {
  readonly kind: "ssh";
  /** The SSH target's id; must pass {@link isSshTargetId}. */
  readonly id: string;
}

/** Where a command runs inside the target's runtime. */
export type ExecutionHost = LocalExecutionHost | SshExecutionHost;

/** A rendered `--host` value: only ever `local` or `ssh:<id>`. */
export type ExecutionHostFlagValue = typeof LOCAL_EXECUTION_HOST_FLAG | `ssh:${string}`;

/**
 * Checks a candidate SSH target id.
 *
 * @param value - Any string, for example a tool argument.
 * @returns True when `value` is 1 to {@link MAX_SSH_TARGET_ID_LENGTH} letters, digits, `.`, `_`
 *   or `-`, starting with a letter or digit, and does not start with one of
 *   {@link OWNED_SSH_TARGET_ID_PREFIXES}. Such an id needs no percent-encoding, so Orca reads
 *   back exactly the id that was sent.
 */
export function isSshTargetId(value: string): boolean {
  return (
    value.length <= MAX_SSH_TARGET_ID_LENGTH &&
    SSH_TARGET_ID_PATTERN.test(value) &&
    !isOwnedSshTargetId(value)
  );
}

/** Whether an id starts with a prefix of a target Orca owns, in any letter case. */
function isOwnedSshTargetId(value: string): boolean {
  const lowered = value.toLowerCase();
  return OWNED_SSH_TARGET_ID_PREFIXES.some((prefix) => lowered.startsWith(prefix));
}

/**
 * Renders an execution host as the value of Orca's `--host` flag. This is the only way the
 * backend may produce `--host`; callers can never pass the flag themselves.
 *
 * @param host - The execution host. It is checked again here, because the type alone cannot
 *   stop a cast or an unchecked id.
 * @returns `local`, or `ssh:<id>`.
 * @throws Error when the kind is not `local` or `ssh`, or the id fails {@link isSshTargetId}.
 *   The message quotes the rule, never the value.
 * @example formatExecutionHostFlag({ kind: "ssh", id: "ssh-1700000000000-abc123" }) // "ssh:ssh-1700000000000-abc123"
 */
export function formatExecutionHostFlag(host: ExecutionHost): ExecutionHostFlagValue {
  if (host.kind === "local") {
    return LOCAL_EXECUTION_HOST_FLAG;
  }
  if (host.kind !== "ssh") {
    throw new Error('Invalid execution host: the kind must be "local" or "ssh"');
  }
  if (!isSshTargetId(host.id)) {
    throw new Error(
      `Invalid SSH target id: use 1-${MAX_SSH_TARGET_ID_LENGTH} letters, digits, ".", "_" or "-", starting with a letter or digit, and not a target Orca owns (${OWNED_PREFIXES_TEXT})`,
    );
  }
  return `${SSH_EXECUTION_HOST_PREFIX}${host.id}`;
}
