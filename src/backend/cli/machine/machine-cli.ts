import { z } from "zod";
import type { OperationAddress } from "../../../catalog/operation.js";
import { createPairedTarget, type TargetName } from "../../../fleet/target.js";
import type { SavedEnvironment } from "../../../fleet/target-naming.js";
import { MIN_REGISTERED_SECRET_LENGTH, registerSecretValues } from "../../../redaction.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import { assertNoNul, renderFlag } from "../argument-rendering.js";
import type { CliCommandRunner } from "../cli-invocation.js";
import { FreshSharedRun } from "./fresh-shared-run.js";

/**
 * The machine-scoped path: Orca's `environment` commands, which manage the pairings saved on the
 * machine running this server rather than acting on a target. It uses the same runner (spawner,
 * allow-listed environment, redaction) as the routed path, never passes a routing flag of its
 * own choosing, and runs only the closed list below. Only the operator commands and the target
 * registry use it; MCP tools reach Orca through the policy gate and the routed backend, which
 * refuses this family for paired targets.
 *
 * Orca reference (pinned commit): `src/cli/specs/environment.ts`, `src/cli/hosts/environment.ts`.
 */

/** Every command this path can run. */
export const MACHINE_COMMANDS = ["environment list", "environment add", "environment rm"] as const;

/** One of {@link MACHINE_COMMANDS}. */
export type MachineCommand = (typeof MACHINE_COMMANDS)[number];

/** The queue machine-scoped commands wait in; `:` keeps it apart from every target name. */
export const MACHINE_QUEUE_KEY = ":machine";

/** An environment's id and name, as Orca's `environment` commands report them. */
const EnvironmentSchema = z.object({ id: z.string(), name: z.string() });

/** The part of `environment list --json` this path reads. Other fields are ignored. */
const EnvironmentListSchema = z.object({ environments: z.array(EnvironmentSchema) });

/**
 * The part of `environment add --json` this path reads (`src/cli/hosts/environment.ts:53-68`,
 * pinned release: `{ environment }`). `updatedExisting` is not in that answer; it is read in case
 * a later Orca reports a refreshed pairing there.
 */
const EnvironmentAddSchema = z.object({
  environment: EnvironmentSchema,
  updatedExisting: z.boolean().optional(),
});

/** What Orca saved for a pairing code. */
export interface SavedPairing {
  /** The environment Orca saved the pairing in: its id and the name it is saved under. */
  readonly environment: SavedEnvironment;
  /**
   * True when Orca refreshed an existing pairing with the same server instead of adding one
   * (`updatedExisting` in `runtime-environment-store-operations.ts:89-105`). At the pinned
   * release the CLI never does: it refuses a code for a server it already has
   * (`runtime-environment-pairing-replace-guards.ts:56-57`).
   */
  readonly updatedExisting: boolean;
}

/** A pairing to save. */
export interface NewPairing {
  /** The target name, also used as the environment name. */
  readonly name: string;
  /** The one-time pairing code (an `orca://` link). Never logged or returned. */
  readonly pairingCode: string;
}

/** Runs the machine-scoped `environment` commands. */
export class MachineCli {
  /**
   * @param runner - The same runner the routed backend uses.
   * @param timeoutMs - The limit for each command (`ORCA_MCP_CALL_TIMEOUT_MS`).
   */
  constructor(
    private readonly runner: CliCommandRunner,
    private readonly timeoutMs: number,
  ) {}

  /**
   * The listing of Orca's saved environments: one `environment list` at a time in this process
   * (an operator's `pair` command is a process of its own, with a listing of its own), shared
   * only by the callers that asked before it started (see {@link FreshSharedRun}). Every reader
   * of the saved environments comes here (the target registry, and the `pair` commands
   * directly), so none can list around it.
   */
  private readonly listing = new FreshSharedRun(
    () => this.readEnvironments(),
    () => callError(machineContext("environment list"), "cancelled", LISTING_CANCELLED_MESSAGE),
  );

  /**
   * Lists Orca's saved environments, from an `environment list` that starts after this call: a
   * pairing removed or added before the call is never missed. Callers that ask before a listing
   * starts share it, and one listing runs at a time in this process.
   *
   * @param signal - Aborting it gives up this caller's wait; the listing goes on for the others.
   * @returns Each environment's id and name.
   * @throws OrcaBackendError when the CLI fails or prints an unexpected result (to every caller
   *   that shared that listing), or `cancelled` when the signal aborts first.
   */
  async listEnvironments(signal?: AbortSignal): Promise<readonly SavedEnvironment[]> {
    return await this.listing.join(signal);
  }

  /**
   * Saves a pairing. Orca takes the code only as `--pairing-code`, so it is passed as one argument
   * to the child process (never through a shell, never logged) and registered as a secret first,
   * so the redactor removes it from anything that might echo it.
   *
   * @param pairing - The name and the pairing code.
   * @returns What Orca saved: read it, because it may differ from what was asked.
   * @throws Error when the name is not a usable target name; OrcaBackendError, before Orca is
   *   run, when the code holds a NUL or is too short to register as a secret (shorter than any
   *   real code, and nothing could remove it from what Orca prints), and when Orca refuses or
   *   answers in an unexpected form.
   */
  async addEnvironment(pairing: NewPairing): Promise<SavedPairing> {
    const target = createPairedTarget({ name: pairing.name, environmentName: pairing.name });
    const context = machineContext("environment add", target.name);
    assertNoNul(pairing.pairingCode, context);
    if (registerSecretValues(secretFormsOf(pairing.pairingCode)) > 0) {
      throw callError(context, "invalid_arguments", SHORT_PAIRING_CODE_MESSAGE);
    }
    // Orca takes the code only as `--pairing-code <code>` (src/cli/specs/environment.ts:54-56), so
    // it is in this child's argument list for the moment the exchange takes. The code is single
    // use and its offer expires.
    const result = await this.run(context, [
      renderFlag("name", target.environmentName),
      renderFlag("pairing-code", pairing.pairingCode),
    ]);
    const saved = parseAnswer(EnvironmentAddSchema, result, context);
    return { environment: saved.environment, updatedExisting: saved.updatedExisting === true };
  }

  /**
   * Removes a saved pairing.
   *
   * @param target - The paired target whose environment to remove.
   * @throws OrcaBackendError when Orca refuses.
   */
  async removeEnvironment(target: { name: TargetName; environmentName: string }): Promise<void> {
    const context = machineContext("environment rm", target.name);
    await this.run(context, [renderFlag("environment", target.environmentName)]);
  }

  /** Runs one `environment list` and reads its answer. */
  private async readEnvironments(): Promise<readonly SavedEnvironment[]> {
    const context = machineContext("environment list");
    const result = await this.run(context, []);
    return parseAnswer(EnvironmentListSchema, result, context).environments;
  }

  /** Runs one command from the closed list with `--json`. */
  private async run(context: CallContext, flagTokens: readonly string[]): Promise<unknown> {
    const outcome = await this.runner.invoke({
      context,
      argv: [...context.operation.name.split(" "), ...flagTokens, renderFlag("json", true)],
      queueKey: MACHINE_QUEUE_KEY,
      // The listing takes the process slot kept for machine commands, so a call's target is never
      // resolved behind a queue of calls.
      isMachineCommand: true,
      timeoutMs: this.timeoutMs,
    });
    return outcome.result;
  }
}

/** Validates a command's result, refusing one in a form this path does not know. */
function parseAnswer<Schema extends z.ZodType>(
  schema: Schema,
  result: unknown,
  context: CallContext,
): z.infer<Schema> {
  const parsed = schema.safeParse(result);
  if (!parsed.success) {
    throw callError(context, "internal", "Orca answered in an unexpected form.");
  }
  return parsed.data;
}

/**
 * Why a pairing code too short to register is refused. It names no value: the code is a secret
 * however short.
 */
const SHORT_PAIRING_CODE_MESSAGE =
  "The pairing code is too short to be one. Paste the whole code or link Orca printed.";

/** What a caller of the listing gets when it stops waiting: the runner's words for a cancel. */
const LISTING_CANCELLED_MESSAGE = "The call to Orca was cancelled.";

/** The error context of a machine-scoped command. */
function machineContext(command: MachineCommand, target?: TargetName): CallContext {
  const operation: OperationAddress = { surface: "cli", name: command };
  return target === undefined ? { operation } : { operation, target };
}

/**
 * The code and, for a pairing link (`orca://pair?code=...`), each query value long enough to be
 * registered on its own, so Orca echoing only the inner code is redacted too. A shorter value is
 * left out on purpose: the registry refuses it, and a real link's only value, its code, is hundreds
 * of characters long.
 */
function secretFormsOf(pairingCode: string): string[] {
  if (!URL.canParse(pairingCode)) {
    return [pairingCode];
  }
  const values = [...new URL(pairingCode).searchParams.values()];
  return [pairingCode, ...values.filter((value) => value.length >= MIN_REGISTERED_SECRET_LENGTH)];
}
