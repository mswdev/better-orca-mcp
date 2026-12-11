/**
 * TEST SUPPORT ONLY: reads a pairing offer the harness server wrote to the shared pairing volume,
 * and masks it on GitHub Actions. The pairing link is a secret: nothing here prints it except as
 * a `::add-mask::` command.
 */
import { readFileSync } from "node:fs";

/** Query values at least this long are treated as secrets in addition to the whole link. */
const MIN_SECRET_LENGTH = 8;

/** A pairing link and every form of it that must never be shown. */
export interface PairingOffer {
  /** The `orca://` pairing link. */
  readonly pairingUrl: string;
  /** The link and each long query value in it. */
  readonly secrets: readonly string[];
}

interface OfferEnvelope {
  result?: { available?: boolean; pairingUrl?: string };
}

/**
 * Reads the offer `orca-ide pair --json` wrote.
 *
 * @param path - The offer file on the pairing volume.
 * @returns The link and its secret forms.
 * @throws Error, without the file's content, when the file holds no available offer.
 */
export function readPairingOffer(path: string): PairingOffer {
  return parsePairingOffer(readFileSync(path, "utf8"));
}

/**
 * Parses what `orca-ide pair --json` printed.
 *
 * @param text - The command's standard output.
 * @returns The link and its secret forms.
 * @throws Error, without the text, when it holds no available offer.
 */
export function parsePairingOffer(text: string): PairingOffer {
  const offer = JSON.parse(text) as OfferEnvelope;
  const pairingUrl = offer.result?.pairingUrl;
  if (offer.result?.available !== true || typeof pairingUrl !== "string") {
    throw new Error("the harness server did not produce a pairing offer");
  }
  const values = [...new URL(pairingUrl).searchParams.values()];
  return {
    pairingUrl,
    secrets: [pairingUrl, ...values.filter((value) => value.length >= MIN_SECRET_LENGTH)],
  };
}

/**
 * On GitHub Actions, registers every secret form with `::add-mask::` so no later log line can
 * show it. Does nothing elsewhere.
 *
 * @param offer - The offer to mask.
 */
export function maskOfferInCi(offer: PairingOffer): void {
  if (process.env.GITHUB_ACTIONS !== "true") {
    return;
  }
  for (const secret of offer.secrets) {
    process.stdout.write(`::add-mask::${secret}\n`);
  }
}
