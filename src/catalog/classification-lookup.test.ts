import { describe, expect, it } from "vitest";
import {
  createClassificationLookup,
  findUnclassifiedOperations,
  getClassificationLookup,
  isSelfOperation,
} from "./classification-lookup.js";
import { CURATED_OPERATIONS } from "./curated-operations.js";
import { parseOperationAddress } from "./operation.js";

const rows = [
  {
    operation: "cli:worktree list",
    operationClass: "read",
    reason: "Lists worktrees.",
    source: "a.ts:1",
  },
  { operation: "rpc:git.diff", operationClass: "read", reason: "Reads a diff.", source: "a.ts:2" },
  {
    operation: "cli:environment rm",
    operationClass: "self",
    reason: "Removes a pairing.",
    source: "a.ts:3",
  },
] as const;

describe("createClassificationLookup", () => {
  it("answers each row's class", () => {
    const lookup = createClassificationLookup(rows);

    const found = lookup.lookup(parseOperationAddress("rpc:git.diff"));

    expect(found).toBe("read");
  });

  it("leaves an operation missing from the rows unclassified", () => {
    const lookup = createClassificationLookup(rows);

    expect(lookup.lookup(parseOperationAddress("cli:worktree rm"))).toBeUndefined();
  });

  it("leaves a malformed address unclassified instead of throwing", () => {
    const lookup = createClassificationLookup(rows);

    expect(lookup.lookup({ surface: "cli", name: "Worktree List" })).toBeUndefined();
  });

  it("refuses a duplicated row", () => {
    const duplicated = [...rows, { ...rows[0], operationClass: "exec" as const }];

    expect(() => createClassificationLookup(duplicated)).toThrow(
      /Duplicate classification for cli:worktree list/,
    );
  });

  it("refuses a malformed row", () => {
    const malformed = [
      { operation: "shell:ls", operationClass: "exec", reason: "x", source: "a.ts:4" },
    ] as const;

    expect(() => createClassificationLookup(malformed)).toThrow(/Invalid operation address/);
  });
});

describe("getClassificationLookup", () => {
  it("reads the checked-in table", () => {
    const lookup = getClassificationLookup();

    expect(lookup.lookup(parseOperationAddress("cli:terminal send"))).toBe("exec");
  });
});

describe("isSelfOperation", () => {
  it.each([
    "cli:environment add",
    "cli:serve",
    "cli:mcp stdio-bridge",
    "cli:agent-context",
    "cli:pair",
  ])("is true for %s", (operation) => {
    expect(isSelfOperation(parseOperationAddress(operation))).toBe(true);
  });

  it.each(["cli:agent list", "cli:mcp list", "cli:host name", "cli:worktree rm"])(
    "is false for %s",
    (operation) => {
      expect(isSelfOperation(parseOperationAddress(operation))).toBe(false);
    },
  );
});

describe("findUnclassifiedOperations", () => {
  it("returns the operations the lookup does not know, in order", () => {
    const lookup = createClassificationLookup(rows);
    const operations = ["cli:worktree rm", "cli:worktree list", "rpc:git.status"].map(
      parseOperationAddress,
    );

    const unclassified = findUnclassifiedOperations(operations, lookup);

    expect(unclassified).toEqual([
      { surface: "cli", name: "worktree rm" },
      { surface: "rpc", name: "git.status" },
    ]);
  });
});

describe("default deny", () => {
  it("leaves no curated operation unclassified", () => {
    expect(findUnclassifiedOperations(CURATED_OPERATIONS)).toEqual([]);
  });
});
