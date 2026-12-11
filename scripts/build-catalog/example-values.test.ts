import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertOnlyExampleValues,
  ORCA_EXAMPLE_ADDRESSES,
  ORCA_EXAMPLE_EMAILS,
  ORCA_EXAMPLE_UUIDS,
} from "./example-values.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const GENERATED = resolve(HERE, "..", "..", "src", "catalog", "generated");
const COMMITTED_CATALOGS = ["orca-cli-catalog.json", "orca-rpc-catalog.json"].map((name) =>
  resolve(GENERATED, name),
);
const ALL_EXAMPLES = [...ORCA_EXAMPLE_ADDRESSES, ...ORCA_EXAMPLE_EMAILS, ...ORCA_EXAMPLE_UUIDS];

describe("assertOnlyExampleValues", () => {
  it("accepts every listed example, loopback and the unspecified address", () => {
    const text = [...ALL_EXAMPLES.map((example) => example.value), "127.0.0.1", "0.0.0.0"].join(
      " ",
    );

    expect(() => assertOnlyExampleValues(text)).not.toThrow();
  });

  it("accepts range shorthand, version numbers and handles that are not email-shaped", () => {
    const text = "LAN (10/8, 172.16/12, 192.168/16); v1.4.302.1; git@host; notes-panel@v1.4.0";

    expect(() => assertOnlyExampleValues(text)).not.toThrow();
  });

  it("refuses an unlisted address, without repeating it", () => {
    const run = () => assertOnlyExampleValues("orca pair --address 192.0.2.10");

    expect(run).toThrow(/an address that is not one of Orca's listed examples/);
    expect(run).not.toThrow(/192\.0\.2\.10/);
  });

  it("refuses an unlisted email-shaped string", () => {
    expect(() => assertOnlyExampleValues("--with someone@example.org")).toThrow(
      /email-shaped string/,
    );
  });

  it.each(["first.2024.last@example.org", "2024.report@example.org"])(
    "refuses an unlisted email-shaped string whose local part holds a number above 255: %s",
    (email) => {
      expect(() => assertOnlyExampleValues(`--with ${email}`)).toThrow(/email-shaped string/);
    },
  );

  it("refuses an unlisted UUID, in either case", () => {
    expect(() => assertOnlyExampleValues("runtime:00000000-0000-4000-8000-000000000000")).toThrow(
      /UUID/,
    );
    expect(() => assertOnlyExampleValues("3540ECF3-47C3-4876-B825-81BF5D6B3595")).toThrow(/UUID/);
  });

  it("accepts the nil and max UUIDs, which Zod's UUID pattern holds", () => {
    const text = "00000000-0000-0000-0000-000000000000|FFFFFFFF-ffff-ffff-ffff-ffffffffffff";

    expect(() => assertOnlyExampleValues(text)).not.toThrow();
  });

  it("lists only values the committed catalogs still hold", () => {
    const catalogs = COMMITTED_CATALOGS.map((file) => readFileSync(file, "utf8"));

    const stale = ALL_EXAMPLES.filter(
      (example) => !catalogs.some((catalog) => catalog.includes(example.value)),
    );

    expect(stale).toEqual([]);
    for (const catalog of catalogs) {
      expect(() => assertOnlyExampleValues(catalog)).not.toThrow();
    }
  });
});
