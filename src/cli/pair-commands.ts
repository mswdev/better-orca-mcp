import type { SavedPairing } from "../backend/cli/machine/machine-cli.js";
import { isValidTargetName, LOCAL_TARGET_NAME, type PairedTarget } from "../fleet/target.js";
import {
  deriveTargetName,
  isEnvironmentId,
  type SavedEnvironment,
} from "../fleet/target-naming.js";
import { redactText } from "../redaction.js";
import { OperatorUsageError, parseOperatorOptions, requireName } from "./operator-arguments.js";
import { EXIT_FAILURE, EXIT_SUCCESS, type OperatorDependencies } from "./operator-context.js";
import { readPairingCode } from "./pairing-code-input.js";
import { printable } from "./terminal-text.js";

/** Why a name cannot be used for a new pairing. */
const INVALID_NAME_MESSAGE =
  'The name must be 1-63 lowercase letters, digits, ".", "_" or "-", starting with a letter or digit, and not "local".';

/**
 * `pair add --name <name>`: saves a pairing under a new target name, reading the one-time code
 * from standard input. The code is never printed or logged. It reports what Orca saved: when
 * Orca used another name or refreshed an existing pairing, it says so and fails.
 *
 * @param args - Arguments after `pair add`.
 * @param dependencies - Standard streams and the pairing store.
 * @returns Success when Orca saved a new pairing under the name; failure otherwise.
 * @throws OperatorUsageError for a bad command line or an invalid or taken name;
 *   PairingCodeInputError for unusable input; OrcaBackendError when Orca refuses the code.
 */
export async function pairAdd(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const name = requireName(parseOperatorOptions(args, ["name"]));
  if (!isValidTargetName(name) || name === LOCAL_TARGET_NAME) {
    throw new OperatorUsageError(INVALID_NAME_MESSAGE);
  }
  assertNameAvailable(await dependencies.pairings.listEnvironments(), name);
  const pairingCode = await readPairingCode(dependencies.stdin);
  const saved = await dependencies.pairings.addEnvironment({ name, pairingCode });
  if (saved.updatedExisting || saved.environment.name !== name) {
    dependencies.stderr.write(`${describeOtherSave(saved, name)}\n`);
    return EXIT_FAILURE;
  }
  dependencies.stdout.write(`Paired ${name}.\n`);
  return EXIT_SUCCESS;
}

/**
 * `pair list [--json]`: lists every target and the saved environments without one.
 *
 * @param args - Arguments after `pair list`.
 * @param dependencies - Standard output and the registry.
 * @returns The exit code.
 * @throws OperatorUsageError for a bad command line; OrcaBackendError when listing fails.
 */
export async function pairList(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const { json } = parseOperatorOptions(args, ["json"]);
  const inventory = await dependencies.registry.inventory();
  const targets = inventory.targets.map((target) =>
    target.kind === "paired"
      ? { name: target.name, kind: target.kind, environmentName: target.environmentName }
      : { name: target.name, kind: target.kind },
  );
  const skipped = inventory.skipped.map((entry) => ({
    environmentName: entry.environment.name,
    reason: entry.reason,
  }));
  if (json) {
    dependencies.stdout.write(`${JSON.stringify({ targets, skipped }, null, 2)}\n`);
    return EXIT_SUCCESS;
  }
  const lines = [
    ...targets.map((target) => `${target.name}\t${target.environmentName ?? "(this machine)"}`),
    ...skipped.map(
      (entry) => `skipped\t${printable(JSON.stringify(entry.environmentName))}: ${entry.reason}`,
    ),
  ];
  dependencies.stdout.write(lines.length === 0 ? "No targets.\n" : `${lines.join("\n")}\n`);
  return EXIT_SUCCESS;
}

/**
 * `pair remove --name <name>`: removes a paired target's saved environment.
 *
 * @param args - Arguments after `pair remove`.
 * @param dependencies - Standard streams, the registry and the pairing store.
 * @returns The exit code: failure when no paired target has that name.
 * @throws OperatorUsageError for a bad command line; OrcaBackendError when Orca refuses.
 */
export async function pairRemove(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const name = requireName(parseOperatorOptions(args, ["name"]));
  const inventory = await dependencies.registry.inventory();
  const target = inventory.targets.find(
    (candidate): candidate is PairedTarget =>
      candidate.kind === "paired" && candidate.name === name,
  );
  if (target === undefined) {
    dependencies.stderr.write("No paired target has that name; see `pair list`.\n");
    return EXIT_FAILURE;
  }
  await dependencies.pairings.removeEnvironment(target);
  dependencies.stdout.write(`Removed ${target.name}.\n`);
  return EXIT_SUCCESS;
}

/**
 * Refuses a name a saved environment already claims, or one that is a saved environment's id,
 * which Orca would select by that id instead (see `name_is_other_id` in `SkipReason`).
 */
function assertNameAvailable(environments: readonly SavedEnvironment[], name: string): void {
  if (environments.some((environment) => claimsName(environment, name))) {
    throw new OperatorUsageError(`A pairing named ${name} already exists.`);
  }
  if (isEnvironmentId(environments, name)) {
    throw new OperatorUsageError(
      `${name} is the id of a saved environment, which Orca would select instead; choose another name.`,
    );
  }
}

/** Says plainly what Orca saved instead of a new pairing under the asked name. */
function describeOtherSave(saved: SavedPairing, name: string): string {
  const used = `"${saved.environment.name}" (${saved.environment.id})`;
  const message = saved.updatedExisting
    ? `Orca refreshed its existing pairing with that server, saved as ${used}, instead of adding ${name}.`
    : `Orca saved the pairing as ${used}, not ${name}.`;
  return printable(redactText(`${message} No target named ${name} was added; see \`pair list\`.`));
}

/** True when a saved environment already has this name, or would make this target name. */
function claimsName(environment: SavedEnvironment, name: string): boolean {
  return (
    environment.name.trim().toLowerCase() === name || deriveTargetName(environment.name) === name
  );
}
