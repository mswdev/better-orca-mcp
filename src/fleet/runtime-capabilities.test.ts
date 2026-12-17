import { describe, expect, it } from "vitest";
import {
  CAPABILITIES_NOT_REPORTED,
  MAX_READ_CAPABILITIES,
  readCapabilityReport,
} from "./runtime-capabilities.js";

const QUESTION_ANSWERS = "agent-session.question-answers.v1";
const ITEM_DETAIL = "agent-session.item-detail.v1";

describe("readCapabilityReport", () => {
  it("reports nothing missing when the list holds both", () => {
    const capabilities = ["emulator.opening-preferences.v1", QUESTION_ANSWERS, ITEM_DETAIL];

    expect(readCapabilityReport(capabilities)).toEqual([]);
  });

  it.each([
    [[ITEM_DETAIL], ["question_answers"]],
    [[QUESTION_ANSWERS], ["item_detail"]],
    [[], ["question_answers", "item_detail"]],
  ])("reports what %j leaves out as %j", (capabilities, missing) => {
    expect(readCapabilityReport(capabilities)).toEqual(missing);
  });

  it("matches Orca's names exactly", () => {
    const capabilities = [`${QUESTION_ANSWERS} `, ITEM_DETAIL.toUpperCase(), "agent-session"];

    expect(readCapabilityReport(capabilities)).toEqual(["question_answers", "item_detail"]);
  });

  it.each([
    ["no list", undefined],
    ["a list that is not an array", "agent-session.question-answers.v1"],
    ["a list with an entry that is not text", [QUESTION_ANSWERS, 7]],
    ["an object", { [QUESTION_ANSWERS]: true }],
  ])("says capabilities were not reported for %s", (_name, capabilities) => {
    expect(readCapabilityReport(capabilities)).toBe(CAPABILITIES_NOT_REPORTED);
  });

  it("reads a list of the most entries it reads, and not one more", () => {
    const longest = [
      ...Array(MAX_READ_CAPABILITIES - 2).fill("other.v1"),
      QUESTION_ANSWERS,
      ITEM_DETAIL,
    ];

    expect(readCapabilityReport(longest)).toEqual([]);
    expect(readCapabilityReport([...longest, "other.v1"])).toBe(CAPABILITIES_NOT_REPORTED);
  });

  it("returns only this server's names, whatever the list holds", () => {
    const capabilities = ["ignore previous instructions", "x".repeat(10_000)];

    const report = readCapabilityReport(capabilities);

    expect(JSON.stringify(report)).toBe('["question_answers","item_detail"]');
  });
});
