/**
 * Assembles every file of `src/backend/native/vendored/`, and writes or compares them.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OrcaPin } from "../../src/config/orca-pin.js";
import {
  BUNDLE_FILE_NAME,
  type ClientBundle,
  FRAMES_SUBSTITUTE,
  substituteImportCount,
  WS_SUBSTITUTE,
} from "./client-bundle.js";
import type { Entries, EntryGroup } from "./entries.js";
import type { LockedExternal } from "./locked-versions.js";
import { declarationFingerprint } from "./signature-fingerprints.js";
import type { RegistryReport } from "./streaming-methods.js";

/** The hand-written facade, copied as `orca-client.d.ts`. */
const FACADE_SOURCE = new URL("./orca-client.d.ts", import.meta.url);
/** File names inside the vendored directory. */
export const VENDORED_FILE_NAMES = {
  bundle: BUNDLE_FILE_NAME,
  facade: "orca-client.d.ts",
  metadata: "orca-client.meta.json",
  licence: "LICENSE",
} as const;

/** Everything the vendored files are made from. */
export interface VendoredInputs {
  readonly pin: OrcaPin;
  readonly checkout: string;
  readonly entries: Entries;
  readonly bundle: ClientBundle;
  readonly externals: readonly LockedExternal[];
  readonly registry: RegistryReport;
}

/**
 * Checks every recorded fingerprint against the checkout's source.
 *
 * @param checkout - The verified Orca checkout.
 * @param entries - The entry list with recorded fingerprints.
 * @throws Error listing each declaration whose fingerprint changed, with its new value.
 */
export function assertFingerprints(checkout: string, entries: Entries): void {
  const changed = [...entries.bundled, ...entries.typesOnly].flatMap((group) =>
    changedFingerprints(checkout, group),
  );
  if (changed.length > 0) {
    throw new Error(
      `Orca declarations changed; compare scripts/vendor-orca-client/orca-client.d.ts with each, ` +
        `then record the new fingerprints in entries.json:\n${changed.join("\n")}`,
    );
  }
}

/** One line per declaration in a group whose fingerprint differs from the recorded one. */
function changedFingerprints(checkout: string, group: EntryGroup): string[] {
  const source = readFileSync(join(checkout, group.module), "utf8");
  return Object.entries(group.exports)
    .map(([name, recorded]) => ({ name, recorded, current: declarationFingerprint(source, name) }))
    .filter((fingerprint) => fingerprint.current !== fingerprint.recorded)
    .map((fingerprint) => `  ${group.module} ${fingerprint.name}: ${fingerprint.current}`);
}

/**
 * The vendored files, by name.
 *
 * @param inputs - The pin, checkout, entries, bundle, externals and registry report.
 * @returns File name to content.
 */
export function vendoredFiles(inputs: VendoredInputs): Map<string, string> {
  return new Map([
    [VENDORED_FILE_NAMES.bundle, inputs.bundle.code],
    [VENDORED_FILE_NAMES.facade, readFileSync(FACADE_SOURCE, "utf8")],
    [VENDORED_FILE_NAMES.metadata, `${JSON.stringify(metadata(inputs), null, 2)}\n`],
    [VENDORED_FILE_NAMES.licence, readFileSync(join(inputs.checkout, "LICENSE"), "utf8")],
  ]);
}

/** The metadata file's content. */
function metadata(inputs: VendoredInputs): Record<string, unknown> {
  return {
    generated: "Do not edit; run `npm run vendor`. Checked by `npm run vendor:check`.",
    orca: { version: inputs.pin.version, tag: inputs.pin.tag, commit: inputs.pin.commit },
    esbuild: inputs.bundle.esbuildVersion,
    bundle: {
      file: VENDORED_FILE_NAMES.bundle,
      bytes: Buffer.byteLength(inputs.bundle.code, "utf8"),
      sha256: createHash("sha256").update(inputs.bundle.code).digest("hex"),
    },
    entries: inputs.entries.bundled,
    facadeTypes: inputs.entries.typesOnly,
    watchedSources: inputs.entries.watched,
    externals: inputs.externals,
    moduleSubstitutions: moduleSubstitutionsOf(inputs.bundle.code),
    streamingMethods: inputs.registry.streaming,
    registryMethodCount: inputs.registry.total,
    notes: {
      fingerprints:
        "Each value under entries and facadeTypes is the SHA-256 of that Orca declaration's " +
        "source text with whitespace collapsed (scripts/vendor-orca-client/signature-fingerprints.ts).",
      watchedSources:
        "Each sha256 under watchedSources is the SHA-256 of that whole Orca file, which this " +
        "server copies from or relies on (scripts/vendor-orca-client/watched-sources.ts).",
      moduleSubstitutions:
        "The two changes the build makes to Orca's code (scripts/vendor-orca-client/client-bundle.ts): " +
        "the bundle imports the ws package from this server's module at specifier instead, only " +
        "the specifier changing (WS_SUBSTITUTE); and the request router's import of module " +
        "resolves to a module the build writes, which wraps Orca's parseRemoteRuntimeJsonText in " +
        "wrapper from specifier (FRAMES_SUBSTITUTE). imports counts each one's import lines.",
      streamingMethods:
        "Read from Orca's method registry at the pin (scripts/vendor-orca-client/streaming-methods.ts): " +
        "the client cannot tell a streamed reply from a whole one, so the backend uses this list.",
    },
  };
}

/**
 * The two substitutions as the metadata records them, each with its import lines in the bundle.
 *
 * @param code - The bundle text.
 * @returns The records.
 */
function moduleSubstitutionsOf(code: string): Record<string, string | number>[] {
  const { importer, module, specifier, wrapper } = FRAMES_SUBSTITUTE;
  return [
    { ...WS_SUBSTITUTE, imports: substituteImportCount(code) },
    { importer, module, specifier, wrapper, imports: substituteImportCount(code, specifier) },
  ];
}

/**
 * Replaces a directory's contents with the vendored files.
 *
 * @param directory - The output directory; created when missing.
 * @param files - File name to content.
 */
export function writeVendoredFiles(directory: string, files: ReadonlyMap<string, string>): void {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  for (const [name, content] of files) {
    writeFileSync(join(directory, name), content);
  }
}

/**
 * Compares a directory with freshly generated files, byte for byte.
 *
 * @param directory - The committed vendored directory.
 * @param generated - A directory holding a fresh generation.
 * @returns One message per missing, extra or different file; empty when identical.
 */
export function compareDirectories(directory: string, generated: string): string[] {
  const committed = new Set(safeReadDirectory(directory));
  const fresh = new Set(readdirSync(generated));
  const names = [...new Set([...committed, ...fresh])].sort();
  return names
    .map((name) => compareFile(name, { committed, fresh, directory, generated }))
    .filter((problem): problem is string => problem !== undefined);
}

/** What {@link compareFile} needs to compare one file. */
interface ComparedDirectories {
  readonly committed: ReadonlySet<string>;
  readonly fresh: ReadonlySet<string>;
  readonly directory: string;
  readonly generated: string;
}

/** A message when one file is missing, extra or different. */
function compareFile(name: string, directories: ComparedDirectories): string | undefined {
  if (!directories.committed.has(name)) {
    return `missing from the committed directory: ${name}`;
  }
  if (!directories.fresh.has(name)) {
    return `not generated any more: ${name}`;
  }
  const committed = readFileSync(join(directories.directory, name));
  const fresh = readFileSync(join(directories.generated, name));
  return committed.equals(fresh) ? undefined : `differs from a fresh generation: ${name}`;
}

/** The names in a directory, or none when it does not exist. */
function safeReadDirectory(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}
