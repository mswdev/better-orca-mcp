/**
 * Prints the production image's build arguments, one `NAME=value` line each, in the form the
 * `build-args` input of docker/build-push-action takes. Used by CI.
 */
import { buildArguments, readBuildInputs } from "./build-inputs.js";

const lines = Object.entries(buildArguments(readBuildInputs())).map(
  ([name, value]) => `${name}=${value}`,
);
process.stdout.write(`${lines.join("\n")}\n`);
