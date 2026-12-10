/**
 * Runs inside the harness runner container: pairs the runner's Orca CLI with the harness server
 * using the offer the server wrote to the shared pairing volume. The pairing code travels only
 * by file and as one argument to the CLI; it is never printed.
 */
import { readFileSync } from "node:fs";
import {
  HARNESS_ENVIRONMENT_NAME,
  type OrcaEnvelope,
  runOrcaJson,
} from "../../src/test-support/orca-cli.js";

const OFFER_PATH = "/pairing/offer.json";
/** Query values at least this long are treated as secrets in addition to the whole link. */
const MIN_SECRET_LENGTH = 8;

interface PairingOffer {
  result?: { available?: boolean; pairingUrl?: string };
}

interface EnvironmentList {
  environments?: Array<{ name?: string }>;
}

/** Reads the pairing link the server wrote. */
function readPairingUrl(): string {
  const offer = JSON.parse(readFileSync(OFFER_PATH, "utf8")) as PairingOffer;
  const pairingUrl = offer.result?.pairingUrl;
  if (offer.result?.available !== true || typeof pairingUrl !== "string") {
    throw new Error("the harness server did not produce a pairing offer");
  }
  return pairingUrl;
}

/** The link and each long query value in it, so neither form can leak. */
function secretsOf(pairingUrl: string): string[] {
  const values = [...new URL(pairingUrl).searchParams.values()];
  return [pairingUrl, ...values.filter((value) => value.length >= MIN_SECRET_LENGTH)];
}

/**
 * On GitHub Actions, registers every secret form of the link with `::add-mask::` before anything
 * else runs, so no later log line can show it. Fails when masking was expected but nothing was
 * registered.
 */
function maskInCi(secrets: readonly string[]): void {
  if (process.env.GITHUB_ACTIONS !== "true") {
    return;
  }
  if (secrets.length === 0) {
    throw new Error("no pairing secret to mask");
  }
  for (const secret of secrets) {
    process.stdout.write(`::add-mask::${secret}\n`);
  }
}

/** True when the runner already has the harness environment saved. */
function isPaired(list: OrcaEnvelope<EnvironmentList>): boolean {
  return (list.result?.environments ?? []).some((entry) => entry.name === HARNESS_ENVIRONMENT_NAME);
}

async function main(): Promise<void> {
  if (isPaired(await runOrcaJson<EnvironmentList>(["environment", "list"]))) {
    console.log("runner already paired with the harness server");
    return;
  }
  const pairingUrl = readPairingUrl();
  const secrets = secretsOf(pairingUrl);
  maskInCi(secrets);
  const added = await runOrcaJson(
    ["environment", "add", "--name", HARNESS_ENVIRONMENT_NAME, "--pairing-code", pairingUrl],
    { secrets },
  );
  if (!added.ok) {
    throw new Error(`pairing failed with Orca error ${added.error?.code ?? "unknown"}`);
  }
  console.log("runner paired with the harness server");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "pairing failed");
  process.exitCode = 1;
});
