/**
 * Runs inside the harness runner container: pairs the runner's Orca CLI with the harness server
 * using the offer the server wrote to the shared pairing volume, and masks the second offer that
 * the `pair add` integration test will use. Pairing codes travel only by file and as one argument
 * to the CLI; they are never printed. Each offer is first checked against what the redactor assumes
 * of one, so a pinned Orca whose offers hold another character or field fails here. The offer the
 * runner pairs with also goes once through the redactor's rule (`checkOfferRule`): its whole text
 * through `isOfferText`, and its code in a line through both redaction levels, which must remove it
 * whole. A failure names only the function to look at, never anything of the offer.
 */
import { existsSync } from "node:fs";
import {
  HARNESS_ENVIRONMENT_NAME,
  type OrcaEnvelope,
  runOrcaJson,
} from "../../src/test-support/orca-cli.js";
import {
  maskOfferInCi,
  type PairingOffer,
  readPairingOffer,
} from "../../src/test-support/pairing-offer.js";
import {
  checkOfferRule,
  describeOfferRuleFailure,
  offerModelProblems,
} from "../../src/test-support/redaction/offer-check.js";

const OFFER_PATH = "/pairing/offer.json";
/** Written by run.sh for the operator `pair add` integration test. */
const OPERATOR_OFFER_PATH = "/pairing/operator-offer.json";

interface EnvironmentList {
  environments?: Array<{ name?: string }>;
}

/**
 * Reads an offer and fails unless the redactor's model of an offer covers it. The message names
 * fields only, never a value.
 */
function readCheckedOffer(path: string): PairingOffer {
  const offer = readPairingOffer(path);
  maskOfferInCi(offer);
  const problems = offerModelProblems(offer.pairingUrl);
  if (problems.length > 0) {
    throw new Error(
      `the pairing offer does not fit the redactor's model of one (src/redaction/encoded-pieces.ts):\n  ${problems.join("\n  ")}`,
    );
  }
  return offer;
}

/**
 * Fails unless the offer fits the redactor's rule. Run once per harness run, on the offer the
 * runner pairs with; the message names a function only.
 */
function assertOfferFitsRule(offer: PairingOffer): void {
  const check = checkOfferRule(offer.pairingUrl);
  if (!check.fits) {
    throw new Error(describeOfferRuleFailure(check.failed));
  }
}

/** True when the runner already has the harness environment saved. */
function isPaired(list: OrcaEnvelope<EnvironmentList>): boolean {
  return (list.result?.environments ?? []).some((entry) => entry.name === HARNESS_ENVIRONMENT_NAME);
}

/** Pairs the runner with the harness server, unless it already is. */
async function pairHarness(): Promise<void> {
  const offer = readCheckedOffer(OFFER_PATH);
  assertOfferFitsRule(offer);
  if (isPaired(await runOrcaJson<EnvironmentList>(["environment", "list"]))) {
    console.log("runner already paired with the harness server");
    return;
  }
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
      readCheckedOffer(OPERATOR_OFFER_PATH);
    }
    return;
  }
  await pairHarness();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "pairing failed");
  process.exitCode = 1;
});
