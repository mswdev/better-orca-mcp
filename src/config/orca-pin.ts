import { readFileSync } from "node:fs";
import { z } from "zod";
// Imported, not read at run time: the bundler inlines it, so the built server carries its pin
// wherever it is installed, with no loose file to ship or find.
import BUNDLED_PIN from "../../orca-pin.json" with { type: "json" };

/** A full 40-character git commit SHA (Orca uses SHA-1 object ids). */
const COMMIT_SHA = /^[0-9a-f]{40}$/;
/** A SHA-256 digest in lowercase hex. */
const SHA256_HEX = /^[0-9a-f]{64}$/;
/** An Orca release version such as `1.4.302`. */
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;

const TarballSchema = z.strictObject({
  file: z.string().regex(/^orca-server-linux-(x64|arm64)\.tar\.gz$/),
  sha256: z.string().regex(SHA256_HEX),
});

/**
 * Schema of `orca-pin.json` at the repository root: the one place that names the Orca release
 * this project builds and tests against. The integration harness, the image, the vendored
 * client and the catalog all read it; nothing else hard-codes an Orca version or commit.
 * Unknown keys are refused, so a stale second commit field cannot linger unnoticed.
 */
export const OrcaPinSchema = z
  .strictObject({
    /** Release version, without the leading `v`. */
    version: z.string().regex(RELEASE_VERSION),
    /** Git tag of the release, `v<version>`. */
    tag: z.string(),
    /**
     * The commit the release tag points to (`<tag>^{commit}`): the source the published tarballs
     * were built from, and the only source that Orca facts, vendoring and the catalog are read at.
     */
    commit: z.string().regex(COMMIT_SHA),
    /** Headless server tarballs from the release, keyed by Orca's architecture name. */
    serverTarballs: z.strictObject({ x64: TarballSchema, arm64: TarballSchema }),
  })
  .refine((pin) => pin.tag === `v${pin.version}`, { message: "tag must be v<version>" });

/** The pinned Orca release. */
export type OrcaPin = z.infer<typeof OrcaPinSchema>;

/**
 * Returns the validated pin: the copy bundled at build time, or a pin file when one is named.
 *
 * @param location - Path or file URL of a pin file to read instead (tests, tooling); omitted, the
 *   bundled copy of the repository root's `orca-pin.json` is used, so no file is read at run time.
 * @returns The validated pin.
 * @throws Error when the named file is missing or not JSON, or the pin does not match
 *   {@link OrcaPinSchema}.
 */
export function loadOrcaPin(location?: string | URL): OrcaPin {
  const raw: unknown =
    location === undefined ? BUNDLED_PIN : JSON.parse(readFileSync(location, "utf8"));
  return OrcaPinSchema.parse(raw);
}
