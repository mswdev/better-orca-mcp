import { describe, expect, it } from "vitest";
import { AMBIENT_SELECTION_VARIABLES } from "../../src/backend/ambient-variables.js";
import { SECOND_RUNTIME_ROWS } from "../../src/backend/cli/routed/second-runtime.js";
import type { OrcaSourceFile } from "./runtime-client-scan.js";
import {
  assertRuntimeClientsReviewed,
  compareRuntimeClients,
  REVIEWED_LOCAL_TRANSPORT_CALLS,
  REVIEWED_LOCAL_TRANSPORT_IMPORTERS,
  REVIEWED_OTHER_IMPORTERS,
  REVIEWED_RUNTIME_CLIENTS,
  type ReviewedLists,
} from "./runtime-clients.js";

const REVEAL = "src/cli/terminals/reveal.ts";
const FLEET = "src/cli/workspaces/fleet.ts";
const EVAL = "src/cli/eval/patch.ts";
const WAKE = "src/cli/runtime/pairing/wake.ts";
const PATHS = "src/cli/hosts/paths.ts";
const IMPORT = "import { RuntimeClient } from '../runtime/client'";
const TRANSPORT_IMPORT = "import { sendRequest } from '../connection/transport'";

/**
 * A small CLI: two files that build a client each, one that only patches the class, one that
 * sends to this machine's runtime, and one that loads the endpoint reader's module for a path.
 */
const SOURCES: readonly OrcaSourceFile[] = [
  {
    file: REVEAL,
    text: `${IMPORT}\nexport function reveal() {\n  return new RuntimeClient(path, undefined, null, null)\n}\n`,
  },
  {
    file: FLEET,
    text: `${IMPORT}\nconst read = {\n  createClient: (id) =>\n    new RuntimeClient(undefined, 1, null, id),\n}\n`,
  },
  { file: EVAL, text: `${IMPORT}\nRuntimeClient.prototype.call = fake\n` },
  {
    file: WAKE,
    text: `${TRANSPORT_IMPORT}\nexport async function wake(metadata) {\n  await sendRequest(metadata, 'wake', {})\n}\n`,
  },
  {
    file: PATHS,
    text: "export async function paths() {\n  return import('../runtime/profile/metadata.js')\n}\n",
  },
];

/** The reviewed lists that match {@link SOURCES}. */
const REVIEWED: ReviewedLists = {
  clients: {
    sites: [
      { file: REVEAL, scope: "reveal", call: "new RuntimeClient(path, undefined, null, null)" },
      { file: FLEET, scope: "createClient", call: "new RuntimeClient(undefined, 1, null, id)" },
    ],
    otherImporters: [{ file: EVAL }],
  },
  localTransport: {
    sites: [{ file: WAKE, scope: "wake", call: "sendRequest(metadata, 'wake', {})" }],
    otherImporters: [{ file: PATHS }],
  },
};

/** The sources with one file's text replaced. */
function withText(file: string, text: string): OrcaSourceFile[] {
  return SOURCES.map((source) => (source.file === file ? { file, text } : source));
}

describe("compareRuntimeClients", () => {
  it("finds no difference when the scan matches the reviewed lists", () => {
    expect(compareRuntimeClients(SOURCES, REVIEWED)).toEqual({ unreviewed: [], gone: [] });
  });

  it("names a construction Orca adds", () => {
    const sources = withText(
      REVEAL,
      `${SOURCES[0]?.text}export function second() {\n  return new RuntimeClient(a, b, null, other)\n}\n`,
    );

    expect(compareRuntimeClients(sources, REVIEWED)).toEqual({
      unreviewed: [`${REVEAL} | second | new RuntimeClient(a, b, null, other)`],
      gone: [],
    });
  });

  it("names a construction Orca removes", () => {
    const sources = withText(FLEET, `${IMPORT}\nconst read = {}\n`);

    expect(compareRuntimeClients(sources, REVIEWED)).toEqual({
      unreviewed: [],
      gone: [`${FLEET} | createClient | new RuntimeClient(undefined, 1, null, id)`],
    });
  });

  it("names a construction whose arguments change the runtime it reaches", () => {
    const sources = withText(
      REVEAL,
      `${IMPORT}\nexport function reveal() {\n  return new RuntimeClient(path, undefined, null, environmentId)\n}\n`,
    );

    const differences = compareRuntimeClients(sources, REVIEWED);

    expect(differences.unreviewed).toEqual([
      `${REVEAL} | reveal | new RuntimeClient(path, undefined, null, environmentId)`,
    ]);
    expect(differences.gone).toEqual([
      `${REVEAL} | reveal | new RuntimeClient(path, undefined, null, null)`,
    ]);
  });

  it("names a second identical construction in the same scope", () => {
    const construction = "  new RuntimeClient(path, undefined, null, null)\n";
    const sources = withText(
      REVEAL,
      `${IMPORT}\nexport function reveal() {\n${construction}${construction}}\n`,
    );

    expect(compareRuntimeClients(sources, REVIEWED).unreviewed).toEqual([
      `${REVEAL} | reveal | new RuntimeClient(path, undefined, null, null)`,
    ]);
  });

  it("names a new file that loads the class, even if it builds no client the scan sees", () => {
    const reexport =
      "import { RuntimeClient } from './runtime/client'\nexport { RuntimeClient as C }\n";
    const sources = [...SOURCES, { file: "src/cli/new.ts", text: reexport }];

    expect(compareRuntimeClients(sources, REVIEWED).unreviewed).toEqual([
      "src/cli/new.ts | loads RuntimeClient",
    ]);
  });

  it("names a reviewed importer that no longer loads the class", () => {
    const sources = withText(EVAL, "export const nothing = 1\n");

    expect(compareRuntimeClients(sources, REVIEWED).gone).toEqual([
      `${EVAL} | loads RuntimeClient`,
    ]);
  });

  it("names a request to this machine's runtime that Orca adds", () => {
    const sources = withText(
      WAKE,
      `${SOURCES[3]?.text}export async function probe(metadata) {\n  await sendRequest(metadata, 'status.get')\n}\n`,
    );

    expect(compareRuntimeClients(sources, REVIEWED)).toEqual({
      unreviewed: [`${WAKE} | probe | sendRequest(metadata, 'status.get')`],
      gone: [],
    });
  });

  it("names a request to this machine's runtime that Orca removes", () => {
    const sources = withText(WAKE, `${TRANSPORT_IMPORT}\nexport const unused = sendRequest\n`);

    expect(compareRuntimeClients(sources, REVIEWED)).toEqual({
      unreviewed: [],
      gone: [`${WAKE} | wake | sendRequest(metadata, 'wake', {})`],
    });
  });

  it("names a new file that dials a socket itself", () => {
    const dial = "import { connect } from 'node:net'\nexport const open = connect\n";
    const sources = [...SOURCES, { file: "src/cli/dial.ts", text: dial }];

    expect(compareRuntimeClients(sources, REVIEWED).unreviewed).toEqual([
      "src/cli/dial.ts | loads the local transport",
    ]);
  });

  it("names a reviewed importer that no longer loads the local transport", () => {
    const sources = withText(PATHS, "export const nothing = 1\n");

    expect(compareRuntimeClients(sources, REVIEWED).gone).toEqual([
      `${PATHS} | loads the local transport`,
    ]);
  });
});

describe("assertRuntimeClientsReviewed", () => {
  it("passes when the scan matches", () => {
    expect(() => assertRuntimeClientsReviewed(SOURCES, REVIEWED)).not.toThrow();
  });

  it("fails naming every difference, added and removed", () => {
    const sources = withText(REVEAL, `${IMPORT}\nfunction other() {\n  new RuntimeClient(x)\n}\n`);

    // An Error compares the whole message, so no other difference may appear.
    expect(() => assertRuntimeClientsReviewed(sources, REVIEWED)).toThrow(
      new Error(
        [
          "Orca's CLI reaches runtimes in ways the reviewed lists do not match; review each in scripts/build-catalog/runtime-clients.ts:",
          `  not reviewed: ${REVEAL} | other | new RuntimeClient(x)`,
          `  no longer in Orca: ${REVEAL} | reveal | new RuntimeClient(path, undefined, null, null)`,
        ].join("\n"),
      ),
    );
  });

  it("checks against the reviewed lists of the pin by default", () => {
    expect(() => assertRuntimeClientsReviewed(SOURCES)).toThrow(/not reviewed: .*reveal/);
  });
});

describe("the reviewed lists", () => {
  it("give every entry a reason", () => {
    const entries = [
      ...REVIEWED_RUNTIME_CLIENTS,
      ...REVIEWED_OTHER_IMPORTERS,
      ...REVIEWED_LOCAL_TRANSPORT_CALLS,
      ...REVIEWED_LOCAL_TRANSPORT_IMPORTERS,
    ];

    expect(entries.filter((entry) => entry.reason.trim().length === 0)).toEqual([]);
  });

  it("name only variables the backend withholds from the CLI", () => {
    const named = [...REVIEWED_RUNTIME_CLIENTS, ...REVIEWED_LOCAL_TRANSPORT_CALLS].flatMap(
      (entry) => entry.withheldVariables ?? [],
    );

    expect(named.length).toBeGreaterThan(0);
    const withheld: readonly string[] = AMBIENT_SELECTION_VARIABLES;
    expect(named.filter((name) => !withheld.includes(name))).toEqual([]);
  });

  it("name exactly the commands the backend's second-runtime rows refuse", () => {
    const named = REVIEWED_RUNTIME_CLIENTS.flatMap((entry) => entry.secondRuntimeCommands ?? []);
    const refused = SECOND_RUNTIME_ROWS.flatMap((row) => row.commands);

    expect([...named].sort()).toEqual([...refused].sort());
  });
});
