import { describe, expect, it } from "vitest";
import type { Entries } from "../../vendor-orca-client/entries.js";
import { declarationFingerprint } from "../../vendor-orca-client/signature-fingerprints.js";
import { fileFingerprint } from "../../vendor-orca-client/watched-sources.js";
import { findVendorDrift, recordCurrentHashes } from "./vendor-changes.js";

const CLIENT = "src/shared/client.ts";
const TYPES = "src/shared/types.ts";
const WATCHED = "src/cli/watched.ts";
const GONE = "src/cli/gone.ts";
const CLIENT_SOURCE = "export function connect(url: string): void {\n  return;\n}\n";
const TYPES_SOURCE = "export interface Frame {\n  id: number;\n}\n";
const WATCHED_SOURCE = "export const LIMIT = 1;\n";

/** Entries recorded against the sources above, every value current. */
function currentEntries(): Entries {
  return {
    bundled: [
      { module: CLIENT, exports: { connect: declarationFingerprint(CLIENT_SOURCE, "connect") } },
    ],
    typesOnly: [
      { module: TYPES, exports: { Frame: declarationFingerprint(TYPES_SOURCE, "Frame") } },
    ],
    watched: [
      {
        module: WATCHED,
        dependent: "src/backend/limit.ts",
        note: "the limit is copied",
        sha256: fileFingerprint(WATCHED_SOURCE),
      },
    ],
  };
}

/** Reads from a checkout holding the files given. */
function checkout(files: Record<string, string>) {
  return (module: string) => {
    const text = files[module];
    if (text === undefined) {
      throw new Error(`ENOENT: ${module}`);
    }
    return text;
  };
}

const SAME = { [CLIENT]: CLIENT_SOURCE, [TYPES]: TYPES_SOURCE, [WATCHED]: WATCHED_SOURCE };

describe("findVendorDrift", () => {
  it("finds nothing when every recorded value is current", () => {
    expect(findVendorDrift(currentEntries(), checkout(SAME))).toEqual({
      watched: [],
      declarations: [],
    });
  });

  it("lists a changed watched file with its dependent, note and new hash", () => {
    const changed = `${WATCHED_SOURCE}// one more line\n`;

    const drift = findVendorDrift(currentEntries(), checkout({ ...SAME, [WATCHED]: changed }));

    expect(drift.watched).toEqual([
      {
        module: WATCHED,
        dependent: "src/backend/limit.ts",
        note: "the limit is copied",
        current: fileFingerprint(changed),
      },
    ]);
  });

  it("lists a watched file that is gone, with no hash", () => {
    const entries = currentEntries();
    const withGone = { ...entries, watched: [{ ...entries.watched[0], module: GONE }] } as Entries;

    const drift = findVendorDrift(withGone, checkout(SAME));

    expect(drift.watched).toEqual([expect.objectContaining({ module: GONE, current: undefined })]);
  });

  it("lists every changed declaration, bundled and types-only, not only the first", () => {
    const client = CLIENT_SOURCE.replace("url: string", "url: URL");
    const types = TYPES_SOURCE.replace("id: number", "id: string");

    const drift = findVendorDrift(
      currentEntries(),
      checkout({ ...SAME, [CLIENT]: client, [TYPES]: types }),
    );

    expect(drift.declarations).toEqual([
      {
        module: CLIENT,
        name: "connect",
        current: declarationFingerprint(client, "connect"),
        problem: undefined,
      },
      {
        module: TYPES,
        name: "Frame",
        current: declarationFingerprint(types, "Frame"),
        problem: undefined,
      },
    ]);
  });

  it("says why a declaration Orca removed cannot be read", () => {
    const drift = findVendorDrift(
      currentEntries(),
      checkout({ ...SAME, [CLIENT]: "export {};\n" }),
    );

    expect(drift.declarations).toEqual([
      {
        module: CLIENT,
        name: "connect",
        current: undefined,
        problem: "expected one exported declaration of connect, found 0",
      },
    ]);
  });

  it("says when a declaration's whole file is gone", () => {
    const files = { [TYPES]: TYPES_SOURCE, [WATCHED]: WATCHED_SOURCE };

    const drift = findVendorDrift(currentEntries(), checkout(files));

    expect(drift.declarations).toEqual([
      { module: CLIENT, name: "connect", current: undefined, problem: "the file is gone" },
    ]);
  });
});

describe("recordCurrentHashes", () => {
  it("records every new value, and keeps the recorded one where none can be read", () => {
    const client = CLIENT_SOURCE.replace("url: string", "url: URL");
    const watched = `${WATCHED_SOURCE}// more\n`;
    const entries = currentEntries();
    const drift = findVendorDrift(entries, checkout({ [CLIENT]: client, [WATCHED]: watched }));

    const recorded = recordCurrentHashes(entries, drift);

    expect(recorded.bundled[0]?.exports.connect).toBe(declarationFingerprint(client, "connect"));
    expect(recorded.typesOnly[0]?.exports.Frame).toBe(entries.typesOnly[0]?.exports.Frame);
    expect(recorded.watched[0]?.sha256).toBe(fileFingerprint(watched));
  });

  it("leaves the entry list it was given alone", () => {
    const entries = currentEntries();
    const before = JSON.stringify(entries);
    const drift = findVendorDrift(entries, checkout({ ...SAME, [WATCHED]: "changed" }));

    recordCurrentHashes(entries, drift);

    expect(JSON.stringify(entries)).toBe(before);
  });
});
