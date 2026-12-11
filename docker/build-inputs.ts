/**
 * What the production image is built from: this package's version and the Orca pin. The smoke
 * test and CI both turn these into the Dockerfile's build arguments through this module, so the
 * two can never pass different values.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadOrcaPin, type OrcaPin } from "../src/config/orca-pin.js";

/** The repository root: the build context. */
export const REPOSITORY_ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The package version and the Orca pin. */
export interface BuildInputs {
  /** `version` from package.json. */
  packageVersion: string;
  /** The validated orca-pin.json. */
  pin: OrcaPin;
}

/**
 * Reads the package version and the Orca pin from the repository.
 *
 * @returns The inputs the image is built from.
 * @throws Error when orca-pin.json is missing or invalid.
 */
export function readBuildInputs(): BuildInputs {
  const packageJson = JSON.parse(readFileSync(`${REPOSITORY_ROOT}package.json`, "utf8"));
  return { packageVersion: String(packageJson.version), pin: loadOrcaPin() };
}

/**
 * The Dockerfile's build arguments. All are public: a version and two published checksums.
 *
 * @param inputs - The package version and the Orca pin.
 * @returns Each build argument by name.
 */
export function buildArguments(inputs: BuildInputs): Record<string, string> {
  return {
    APP_VERSION: inputs.packageVersion,
    ORCA_VERSION: inputs.pin.version,
    ORCA_SHA256_X64: inputs.pin.serverTarballs.x64.sha256,
    ORCA_SHA256_ARM64: inputs.pin.serverTarballs.arm64.sha256,
  };
}
