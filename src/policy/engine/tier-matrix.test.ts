import { describe, expect, it } from "vitest";
import { OPERATION_CLASSES } from "../../catalog/operation.js";
import { TIERS, TRANSPORT_MODES } from "../tier.js";
import { CONFIRMED_CLASS, LOWEST_TIER_FOR_COLUMN, TIER_MATRIX } from "./tier-matrix.js";

const COLUMNS = [...OPERATION_CLASSES, "unclassified"] as const;

describe("TIER_MATRIX", () => {
  it("asks for confirmation only in the confirmed class's column", () => {
    const confirmCells = TRANSPORT_MODES.flatMap((mode) =>
      TIERS.flatMap((tier) =>
        COLUMNS.filter((column) => TIER_MATRIX[mode][tier][column] === "confirm"),
      ),
    );

    expect(new Set(confirmCells)).toEqual(new Set([CONFIRMED_CLASS]));
  });

  it("never runs self over HTTP", () => {
    const selfOverHttp = TIERS.map((tier) => TIER_MATRIX.http[tier].self);

    expect(new Set(selfOverHttp)).toEqual(new Set(["self_over_http"]));
  });
});

describe("LOWEST_TIER_FOR_COLUMN", () => {
  it.each(COLUMNS)("names the lowest stdio tier that may run %s", (column) => {
    const runnable = TIERS.filter((tier) =>
      ["allow", "confirm"].includes(TIER_MATRIX.stdio[tier][column]),
    );

    expect(LOWEST_TIER_FOR_COLUMN[column]).toBe(runnable[0]);
  });
});
