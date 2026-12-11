/**
 * Runs on the host: holds this run's secrets (bearer tokens, pairing links and their codes) in
 * memory only, masks them on GitHub Actions, registers them with the shared redactor so no line
 * the driver prints can show them, and counts their occurrences in captured text. Only counts
 * are ever printed.
 */
import { registerSecretValues } from "../../src/redaction.js";

/** Every secret form is at least this long (as `parsePairingOffer` keeps them), so a match is no coincidence. */
const MIN_SECRET_LENGTH = 8;
/** The planted control: a value the scanner must find, proving it can fail. */
const PLANTED_SECRET = "planted-control-value-0123456789";

/** One text to scan and what it is. */
export interface ScanSource {
  /** What the text is, for the report: never the text itself. */
  readonly name: string;
  readonly text: string;
}

/** What one source holds. */
export interface ScanFinding {
  readonly name: string;
  readonly bytes: number;
  /** Occurrences of any secret. */
  readonly occurrences: number;
}

/** This run's secrets. */
export class SecretSet {
  private readonly values: string[] = [];

  /**
   * Adds secrets: masks them on GitHub Actions and registers them with the shared redactor.
   *
   * @param secrets - The values; each must be at least {@link MIN_SECRET_LENGTH} characters.
   * @throws Error, without the value, for a shorter one.
   */
  add(...secrets: readonly string[]): void {
    for (const secret of secrets) {
      if (secret.length < MIN_SECRET_LENGTH) {
        throw new Error(
          `a secret shorter than ${MIN_SECRET_LENGTH} characters cannot be scanned for`,
        );
      }
      maskInCi(secret);
      this.values.push(secret);
    }
    registerSecretValues(secrets);
  }

  /** How many secret forms the run holds. */
  get size(): number {
    return this.values.length;
  }

  /**
   * Counts the secrets in each source.
   *
   * @param sources - The captured texts.
   * @returns One finding per source, in order.
   */
  scan(sources: readonly ScanSource[]): ScanFinding[] {
    return sources.map((source) => ({
      name: source.name,
      bytes: Buffer.byteLength(source.text),
      occurrences: countOccurrences(source.text, this.values),
    }));
  }
}

/**
 * Proves the scanner finds a secret: a planted value in a text must be counted once.
 *
 * @returns Whether the planted value was found exactly once.
 */
export function scannerFindsPlantedSecret(): boolean {
  return countOccurrences(`before ${PLANTED_SECRET} after`, [PLANTED_SECRET]) === 1;
}

/** Occurrences of every value in a text. */
function countOccurrences(text: string, values: readonly string[]): number {
  return values.reduce((total, value) => total + (text.split(value).length - 1), 0);
}

/** On GitHub Actions, hides a value in every later log line. */
function maskInCi(secret: string): void {
  if (process.env.GITHUB_ACTIONS === "true") {
    process.stdout.write(`::add-mask::${secret}\n`);
  }
}
