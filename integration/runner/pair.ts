/**
 * Runs inside the harness runner container: pairs the runner's Orca CLI with the harness server
 * using the offer the server wrote to the shared pairing volume, and masks the second offer that
 * the `pair add` integration test will use. Pairing codes travel only by file and as one argument
 * to the CLI; they are never printed.
 */
import { existsSync } from "node:fs";
import {
  HARNESS_ENVIRONMENT_NAME,
  type OrcaEnvelope,
  runOrcaJson,
} from "../../src/test-support/orca-cli.js";
import { maskOfferInCi, readPairingOffer } from "../../src/test-support/pairing-offer.js";

const OFFER_PATH = "/pairing/offer.json";
/** Written by run.sh for the operator `pair add` integration test. */
const OPERATOR_OFFER_PATH = "/pairing/operator-offer.json";

interface EnvironmentList {
  environments?: Array<{ name?: string }>;
}

/** True when the runner already has the harness environment saved. */
function isPaired(list: OrcaEnvelope<EnvironmentList>): boolean {
  return (list.result?.environments ?? []).some((entry) => entry.name === HARNESS_ENVIRONMENT_NAME);
}

/** Pairs the runner with the harness server, unless it already is. */
async function pairHarness(): Promise<void> {
  if (isPaired(await runOrcaJson<EnvironmentList>(["environment", "list"]))) {
    console.log("runner already paired with the harness server");
    return;
  }
  const offer = readPairingOffer(OFFER_PATH);
  maskOfferInCi(offer);
  const added = await runOrcaJson(
    ["environment", "add", "--name", HARNESS_ENVIRONMENT_NAME, "--pairing-code", offer.pairingUrl],
    { secrets: offer.secrets },
  );
  if (!added.ok) {
    throw new Error(`pairing failed with Orca error ${added.error?.code ?? "unknown"}`);
  }
  console.log("runner paired with the harness server");
}

async function main(): Promise<void> {
  if (process.argv.includes("--mask-operator-offer")) {
    if (existsSync(OPERATOR_OFFER_PATH)) {
      maskOfferInCi(readPairingOffer(OPERATOR_OFFER_PATH));
    }
    return;
  }
  await pairHarness();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "pairing failed");
  process.exitCode = 1;
});
