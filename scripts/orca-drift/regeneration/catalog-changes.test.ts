import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  CatalogDocument,
  CliCommandEntry,
  RpcCatalogDocument,
  RpcMethodEntry,
} from "../../../src/catalog/catalog-entry.js";
import {
  type ClassificationSnapshot,
  compareCatalogs,
  compareEntries,
  findStaleRows,
  findUnclassified,
  readCatalogs,
} from "./catalog-changes.js";

/** A committed catalog document, parsed afresh so a test can change it. */
function committed<T>(file: string): T {
  const url = new URL(`../../../src/catalog/generated/${file}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as T;
}

/** Small documents: the first two commands and the first two methods of the committed ones. */
function smallDocuments() {
  const cli = committed<CatalogDocument>("orca-cli-catalog.json");
  const rpc = committed<RpcCatalogDocument>("orca-rpc-catalog.json");
  cli.cli.commands = cli.cli.commands.slice(0, 2);
  rpc.rpc.methods = rpc.rpc.methods.slice(0, 2);
  return { cli, rpc };
}

/** A command like the first, under another name and with no aliases. */
function commandNamed(document: CatalogDocument, name: string): CliCommandEntry {
  return { ...(document.cli.commands[0] as CliCommandEntry), name, aliases: [] };
}

/** A method like the first, under another name. */
function methodNamed(document: RpcCatalogDocument, name: string): RpcMethodEntry {
  return { ...(document.rpc.methods[0] as RpcMethodEntry), name };
}

/** Every operation of the documents, classified. */
function everythingClassified(
  documents: ReturnType<typeof smallDocuments>,
): ClassificationSnapshot {
  const catalogs = readCatalogs(documents);
  return {
    operations: [
      ...catalogs.cli.names.map((name) => `cli:${name}`),
      ...documents.cli.cli.preParserEntryPoints.map((entry) => `cli:${entry.name}`),
      ...catalogs.rpc.names.map((name) => `rpc:${name}`),
    ],
    pendingMethods: [],
  };
}

describe("compareEntries", () => {
  it("lists added and removed names, and the fields of each changed entry", () => {
    const before = [
      { name: "a", summary: "one", flags: [] },
      { name: "b", summary: "two", flags: [] },
    ];
    const after = [
      { name: "b", summary: "two", flags: ["--x"] },
      { name: "c", summary: "three", flags: [] },
    ];

    const changes = compareEntries(before, after);

    expect(changes).toEqual({
      before: 2,
      after: 2,
      added: ["c"],
      removed: ["a"],
      changed: [{ name: "b", fields: ["flags"] }],
      reorderedOnly: 0,
    });
  });

  it("counts an entry whose only change is its registration order, and lists it nowhere", () => {
    const changes = compareEntries([{ name: "a", order: 1 }], [{ name: "a", order: 2 }]);

    expect(changes.changed).toEqual([]);
    expect(changes.reorderedOnly).toBe(1);
  });

  it("lists an entry that moved and changed, with its order among the fields", () => {
    const changes = compareEntries(
      [{ name: "a", order: 1, summary: "x" }],
      [{ name: "a", order: 2, summary: "y" }],
    );

    expect(changes.changed).toEqual([{ name: "a", fields: ["order", "summary"] }]);
  });

  it("notices a field one side lacks", () => {
    const changes = compareEntries([{ name: "a", hidden: true }], [{ name: "a" }]);

    expect(changes.changed).toEqual([{ name: "a", fields: ["hidden"] }]);
  });
});

describe("compareCatalogs", () => {
  it("finds the new operations unclassified and the removed ones' rows stale", () => {
    const before = smallDocuments();
    const after = smallDocuments();
    const removed = after.cli.cli.commands[0]?.name ?? "";
    after.cli.cli.commands = [
      after.cli.cli.commands[1] as CliCommandEntry,
      commandNamed(after.cli, "zz new"),
    ];
    after.rpc.rpc.methods.push(methodNamed(after.rpc, "zz.new"));

    const changes = compareCatalogs(
      readCatalogs(before),
      readCatalogs(after),
      everythingClassified(before),
    );

    expect(changes.cli.added).toEqual(["zz new"]);
    expect(changes.cli.removed).toEqual([removed]);
    expect(changes.rpc.added).toEqual(["zz.new"]);
    expect(changes.unclassified).toEqual(["cli:zz new", "rpc:zz.new"]);
    expect(changes.staleRows).toEqual([`cli:${removed}`]);
  });
});

describe("findUnclassified", () => {
  it("is empty when every operation has a row", () => {
    const documents = smallDocuments();

    expect(findUnclassified(readCatalogs(documents), everythingClassified(documents))).toEqual([]);
  });

  it("counts an alias and a pre-parser entry point as operations of their own", () => {
    const documents = smallDocuments();
    const classification = everythingClassified(documents);
    documents.cli.cli.commands[0] = {
      ...(documents.cli.cli.commands[0] as CliCommandEntry),
      aliases: ["zz alias"],
    };
    documents.cli.cli.preParserEntryPoints.push({ name: "zz entry", source: "src/cli/index.ts" });

    const unclassified = findUnclassified(readCatalogs(documents), classification);

    expect(unclassified).toEqual(["cli:zz alias", "cli:zz entry"]);
  });

  it("leaves out a method listed as pending", () => {
    const documents = smallDocuments();
    const classification = everythingClassified(documents);
    documents.rpc.rpc.methods.push(methodNamed(documents.rpc, "zz.pending"));

    const unclassified = findUnclassified(readCatalogs(documents), {
      ...classification,
      pendingMethods: ["zz.pending"],
    });

    expect(unclassified).toEqual([]);
  });
});

describe("findStaleRows", () => {
  it("lists classified operations the release no longer has, in the classification's order", () => {
    const documents = smallDocuments();
    const classification = everythingClassified(documents);

    const stale = findStaleRows(readCatalogs(documents), {
      ...classification,
      operations: ["rpc:zz.gone", ...classification.operations, "cli:zz gone"],
    });

    expect(stale).toEqual(["rpc:zz.gone", "cli:zz gone"]);
  });
});
