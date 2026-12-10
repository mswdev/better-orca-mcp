/**
 * Operations: the address of one thing Orca can do, through its CLI (`cli:worktree list`) or its
 * runtime RPC (`rpc:git.diff`), and the class that decides which tiers may run it.
 */

/** The two ways to reach Orca. */
export const OPERATION_SURFACES = ["cli", "rpc"] as const;

/** How an operation is reached. */
export type OperationSurface = (typeof OPERATION_SURFACES)[number];

/**
 * What an operation can do, which decides the tier that may run it.
 * - `read`: observes only.
 * - `message`: messages an existing agent or answers its question.
 * - `write`: changes Orca state without running commands.
 * - `exec`: amounts to running commands (terminal input, file writes, launching an agent).
 * - `destructive`: removes or overwrites something that cannot be recovered.
 * - `admin`: changes accounts, settings, skills, hosts or desktop control.
 * - `self`: acts on the machine running this server instead of on a target.
 */
export const OPERATION_CLASSES = [
  "read",
  "message",
  "write",
  "exec",
  "destructive",
  "admin",
  "self",
] as const;

/** One of {@link OPERATION_CLASSES}. */
export type OperationClass = (typeof OPERATION_CLASSES)[number];

/** Where one operation lives. Its string form is `<surface>:<name>`. */
export interface OperationAddress {
  /** `cli` for an Orca CLI command, `rpc` for a runtime RPC method. */
  readonly surface: OperationSurface;
  /** The CLI command path (`worktree list`) or the RPC method name (`git.diff`). */
  readonly name: string;
}

/** One operation in the catalog. */
export interface Operation {
  /** Where it lives. */
  readonly address: OperationAddress;
  /** Its class, or `undefined` while unclassified (which requires the `full` tier). */
  readonly operationClass?: OperationClass;
  /** One-line description. */
  readonly summary: string;
}

/** Longest accepted operation name. */
export const MAX_OPERATION_NAME_LENGTH = 128;

/** One to six lowercase command words (letters, digits, `-`), single spaces between them. */
const CLI_NAME_PATTERN = /^[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*){0,5}$/;
/** Two or more dot-separated camelCase segments, for example `agentSession.subscribeStatus`. */
const RPC_NAME_PATTERN = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/;
const SURFACE_SEPARATOR = ":";

/**
 * Checks an operation name against the rules of its surface.
 *
 * @param address - A candidate address.
 * @returns True when the name is valid for the surface.
 */
export function isValidOperationAddress(address: OperationAddress): boolean {
  if (!isOperationSurface(address.surface) || address.name.length > MAX_OPERATION_NAME_LENGTH) {
    return false;
  }
  const pattern = address.surface === "cli" ? CLI_NAME_PATTERN : RPC_NAME_PATTERN;
  return pattern.test(address.name);
}

/**
 * Parses the string form of an operation address.
 *
 * @param value - For example `cli:worktree list` or `rpc:git.diff`.
 * @returns The address.
 * @throws Error when the surface is unknown or the name breaks its surface's rules.
 * @example parseOperationAddress("rpc:git.diff") // { surface: "rpc", name: "git.diff" }
 */
export function parseOperationAddress(value: string): OperationAddress {
  const separatorIndex = value.indexOf(SURFACE_SEPARATOR);
  const surface = value.slice(0, separatorIndex);
  if (separatorIndex < 0 || !isOperationSurface(surface)) {
    throw new Error('Invalid operation address: expected "cli:<command>" or "rpc:<method>"');
  }
  const address = { surface, name: value.slice(separatorIndex + 1) };
  if (!isValidOperationAddress(address)) {
    throw new Error(`Invalid operation address: malformed ${surface} name`);
  }
  return address;
}

/**
 * Formats an address as `<surface>:<name>`.
 *
 * @param address - A valid address.
 * @returns Its string form.
 * @throws Error when the address is not valid, so a malformed name never reaches a log or a client.
 */
export function formatOperationAddress(address: OperationAddress): string {
  if (!isValidOperationAddress(address)) {
    throw new Error("Invalid operation address");
  }
  return `${address.surface}${SURFACE_SEPARATOR}${address.name}`;
}

/**
 * Checks for a known surface.
 *
 * @param value - Any string.
 * @returns True for `cli` and `rpc`.
 */
export function isOperationSurface(value: string): value is OperationSurface {
  return (OPERATION_SURFACES as readonly string[]).includes(value);
}

/**
 * Checks for a known operation class.
 *
 * @param value - Any string.
 * @returns True for one of {@link OPERATION_CLASSES}.
 */
export function isOperationClass(value: string): value is OperationClass {
  return (OPERATION_CLASSES as readonly string[]).includes(value);
}
