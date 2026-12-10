/**
 * Prints the Docker build arguments for the harness images from orca-pin.json, one
 * `NAME=value` line each, for `docker compose --env-file`.
 */
import { loadOrcaPin } from "../src/config/orca-pin.js";

const pin = loadOrcaPin();
process.stdout.write(
  [
    `ORCA_VERSION=${pin.version}`,
    `ORCA_SHA256_X64=${pin.serverTarballs.x64.sha256}`,
    `ORCA_SHA256_ARM64=${pin.serverTarballs.arm64.sha256}`,
    "",
  ].join("\n"),
);
