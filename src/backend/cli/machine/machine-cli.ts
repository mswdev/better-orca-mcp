import { z } from "zod";
import type { OperationAddress } from "../../../catalog/operation.js";
import { createPairedTarget, type TargetName } from "../../../fleet/target.js";
import type { SavedEnvironment } from "../../../fleet/target-naming.js";
import { registerSecretValues } from "../../../redaction.js";
import { assertNoNul, renderFlag } from "../argument-rendering.js";
import type { CliCommandRunner } from "../cli-invocation.js";
import { type CallContext, callError } from "../error-mapping.js";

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

/** The part of `environment list --json` this path reads. Other fields are ignored. */
/** Query values of a pairing link at least this long are registered as secrets on their own. */
const MIN_SECRET_VALUE_LENGTH = 8;

const EnvironmentListSchema = z.object({
  environments: z.array(z.object({ id: z.string(), name: z.string() })),
});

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
   * Lists Orca's saved environments.
   *
   * @returns Each environment's id and name.
   * @throws OrcaBackendError when the CLI fails or prints an unexpected result.
   */
  async listEnvironments(): Promise<readonly SavedEnvironment[]> {
    const context = machineContext("environment list");
    const result = await this.run(context, []);
    const parsed = EnvironmentListSchema.safeParse(result);
    if (!parsed.success) {
      throw callError(context, "internal", "Orca listed its environments in an unexpected form.");
    }
    return parsed.data.environments;
  }

  /**
   * Saves a pairing. Orca takes the code only as `--pairing-code`, so it is passed as one argument
   * to the child process (never through a shell, never logged) and registered as a secret first,
   * so the redactor removes it from anything that might echo it.
   *
   * @param pairing - The name and the pairing code.
   * @throws Error when the name is not a usable target name; OrcaBackendError when Orca refuses.
   */
  async addEnvironment(pairing: NewPairing): Promise<void> {
    const target = createPairedTarget({ name: pairing.name, environmentName: pairing.name });
    const context = machineContext("environment add", target.name);
    assertNoNul(pairing.pairingCode, context);
    registerSecretValues(secretFormsOf(pairing.pairingCode));
    // Orca takes the code only as `--pairing-code <code>` (src/cli/specs/environment.ts:54-56), so
    // it is in this child's argument list for the moment the exchange takes. The code is single
    // use and its offer expires.
    await this.run(context, [
      renderFlag("name", target.environmentName),
      renderFlag("pairing-code", pairing.pairingCode),
    ]);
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

  /** Runs one command from the closed list with `--json`. */
  private async run(context: CallContext, flagTokens: readonly string[]): Promise<unknown> {
    const outcome = await this.runner.invoke({
      context,
      argv: [...context.operation.name.split(" "), ...flagTokens, renderFlag("json", true)],
      queueKey: MACHINE_QUEUE_KEY,
      timeoutMs: this.timeoutMs,
    });
    return outcome.result;
  }
}

/** The error context of a machine-scoped command. */
function machineContext(command: MachineCommand, target?: TargetName): CallContext {
  const operation: OperationAddress = { surface: "cli", name: command };
  return target === undefined ? { operation } : { operation, target };
}

/**
 * The code and, for a pairing link (`orca://pair?code=...`), each query value long enough to be a
 * secret on its own, so Orca echoing only the inner code is redacted too.
 */
function secretFormsOf(pairingCode: string): string[] {
  if (!URL.canParse(pairingCode)) {
    return [pairingCode];
  }
  const values = [...new URL(pairingCode).searchParams.values()];
  return [pairingCode, ...values.filter((value) => value.length >= MIN_SECRET_VALUE_LENGTH)];
}
