/**
 * What changed, at the new release, among the Orca code this server vendors or relies on: every
 * watched file whose hash changed and every fingerprinted declaration whose text changed
 * (`scripts/vendor-orca-client/entries.json`). Each needs a person to compare it with what depends
 * on it before its new value is recorded, so the bump lists them all and records none of them.
 *
 * The vendoring script stops at the first kind of change it meets, so its message is not the list:
 * this module compares every entry itself, with the vendoring script's own hash functions.
 */
import type { Entries, EntryGroup } from "../../vendor-orca-client/entries.js";
import { declarationFingerprint } from "../../vendor-orca-client/signature-fingerprints.js";
import { fileFingerprint } from "../../vendor-orca-client/watched-sources.js";

/** Reads one Orca file by its path in the checkout; throws when the file is gone. */
export type ReadOrcaSource = (module: string) => string;

/** A watched Orca file whose whole-text hash changed. */
export interface WatchedChange {
  readonly module: string;
  /** This server's file that copies from it or relies on it. */
  readonly dependent: string;
  /** What the dependent takes from it, from `entries.json`. */
  readonly note: string;
  /** Its new hash; undefined when the file is gone. */
  readonly current: string | undefined;
}

/** A fingerprinted Orca declaration whose text changed or can no longer be found. */
export interface DeclarationChange {
  readonly module: string;
  readonly name: string;
  /** Its new fingerprint; undefined when it can no longer be read. */
  readonly current: string | undefined;
  /** Why it can no longer be read, when it cannot. */
  readonly problem: string | undefined;
}

/** Every change among the vendored entries. */
export interface VendorDrift {
  readonly watched: readonly WatchedChange[];
  readonly declarations: readonly DeclarationChange[];
}

/**
 * Compares every watched file and fingerprinted declaration with the new release's source.
 *
 * @param entries - The checked-in entry list.
 * @param read - Reads a file from the new release's checkout.
 * @returns Every change, in the entry list's order.
 */
export function findVendorDrift(entries: Entries, read: ReadOrcaSource): VendorDrift {
  const watched = entries.watched
    .map((source) => ({ ...source, current: hashOrUndefined(source.module, read) }))
    .filter((change) => change.current !== change.sha256)
    .map(({ module, dependent, note, current }) => ({ module, dependent, note, current }));
  const declarations = [...entries.bundled, ...entries.typesOnly].flatMap((group) =>
    changedDeclarations(group, read),
  );
  return { watched, declarations };
}

/** A file's hash, or undefined when it cannot be read. */
function hashOrUndefined(module: string, read: ReadOrcaSource): string | undefined {
  try {
    return fileFingerprint(read(module));
  } catch {
    return undefined;
  }
}

/** The declarations of one module whose fingerprint differs from the recorded one. */
function changedDeclarations(group: EntryGroup, read: ReadOrcaSource): DeclarationChange[] {
  let source: string;
  try {
    source = read(group.module);
  } catch {
    return Object.keys(group.exports).map((name) =>
      missing(group.module, name, "the file is gone"),
    );
  }
  return Object.entries(group.exports)
    .map(([name, recorded]) => ({ ...fingerprintOrProblem(group.module, name, source), recorded }))
    .filter((change) => change.current !== change.recorded)
    .map(({ module, name, current, problem }) => ({ module, name, current, problem }));
}

/** One declaration's fingerprint, or why it cannot be taken. */
function fingerprintOrProblem(module: string, name: string, source: string): DeclarationChange {
  try {
    return { module, name, current: declarationFingerprint(source, name), problem: undefined };
  } catch (error) {
    return missing(module, name, error instanceof Error ? error.message : "unreadable");
  }
}

/** A declaration that can no longer be read. */
function missing(module: string, name: string, problem: string): DeclarationChange {
  return { module, name, current: undefined, problem };
}

/**
 * The entry list with every new hash and fingerprint recorded. Used only for a candidate build in
 * the bump's temporary copy, to learn whether the bundle's bytes would change; it is never written
 * to the repository, where each value waits for a person to compare the change.
 *
 * @param entries - The checked-in entry list.
 * @param drift - The changes found by {@link findVendorDrift}.
 * @returns A new entry list; a value that cannot be read keeps its recorded one.
 */
export function recordCurrentHashes(entries: Entries, drift: VendorDrift): Entries {
  const watched = new Map(drift.watched.map((change) => [change.module, change.current]));
  const declarations = new Map(
    drift.declarations.map((change) => [`${change.module}#${change.name}`, change.current]),
  );
  const recordGroup = (group: EntryGroup): EntryGroup => ({
    module: group.module,
    exports: Object.fromEntries(
      Object.entries(group.exports).map(([name, recorded]) => [
        name,
        declarations.get(`${group.module}#${name}`) ?? recorded,
      ]),
    ),
  });
  return {
    bundled: entries.bundled.map(recordGroup),
    typesOnly: entries.typesOnly.map(recordGroup),
    watched: entries.watched.map((source) => ({
      ...source,
      sha256: watched.get(source.module) ?? source.sha256,
    })),
  };
}
