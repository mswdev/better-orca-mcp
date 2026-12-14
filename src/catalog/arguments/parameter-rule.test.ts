import { describe, expect, it } from "vitest";
import type { ClassificationLookup } from "../classification.js";
import { getClassificationLookup } from "../classification-lookup.js";
import type { ArgumentRule } from "../classification-row.js";
import { parseOperationAddress } from "../operation.js";
import { classifyParameters, classifyRpcCall, MAX_PARAMETER_DEPTH } from "./parameter-rule.js";

const RESPOND_TO_QUESTION = parseOperationAddress("rpc:agentSession.respondToQuestion");
const lookup = getClassificationLookup();
const rule = lookup.argumentRule(RESPOND_TO_QUESTION) as ArgumentRule;

/** The class the checked-in row gives a call of `agentSession.respondToQuestion`. */
function classOf(params: unknown): string | undefined {
  return classifyRpcCall(RESPOND_TO_QUESTION, params, lookup);
}

/** One answer, as this server's tool sends it. */
function answer(questionId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { questionId, optionIds: ["option-1"], ...extra };
}

/** A plain call answering `count` questions, as this server's tool sends it. */
function plainCall(count = 1, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    envelope: {
      sessionId: "session-1",
      clientOperationId: "1765432100000-0123456789abcdef0123456789abcdef",
      expectedRuntimeFence: null,
      payloadFingerprint: "0".repeat(64),
    },
    itemId: "item-1",
    expectedRevision: 3,
    answers: Array.from({ length: count }, (_, index) => answer(`q${index + 1}`)),
    ...extra,
  };
}

/** A plain call whose answer at `position` carries `extra`. */
function callWithAnswerAt(position: number, extra: Record<string, unknown>) {
  const call = plainCall(4);
  const answers = call.answers as Record<string, unknown>[];
  answers[position] = { ...answers[position], ...extra };
  return call;
}

/** A rule whose only plain path is `path`. */
function ruleWith(path: string): ArgumentRule {
  return {
    plainFlags: [],
    otherFlags: [],
    otherwise: "write",
    parameters: { plainPaths: [{ path, reason: "test.ts" }], otherPaths: [] },
  };
}

/** `{ a: { a: ... { a: "leaf" } } }`, `depth` objects deep. */
function nested(depth: number): unknown {
  let value: unknown = "leaf";
  for (let level = 0; level < depth; level += 1) {
    value = { a: value };
  }
  return value;
}

describe("classifyParameters on agentSession.respondToQuestion", () => {
  it("keeps message for the plain call: option ids and the caller's text, for up to 4 questions", () => {
    const withText = callWithAnswerAt(2, { other: "the caller's words" });

    expect(classOf(plainCall(1))).toBe("message");
    expect(classOf(withText)).toBe("message");
  });

  it.each([0, 1, 2, 3])("is write when the answer at position %i attaches a file", (position) => {
    const call = callWithAnswerAt(position, { attachments: ["/path/to/data"] });

    expect(classOf(call)).toBe("write");
  });

  it("is write for an empty attachments list too: the path is not plain, whatever it holds", () => {
    expect(classOf(callWithAnswerAt(0, { attachments: [] }))).toBe("write");
  });

  it("is write for the older packed optionId form", () => {
    const { answers: _answers, ...rest } = plainCall();

    expect(classOf({ ...rest, optionId: "question-group:[]" })).toBe("write");
  });

  it.each([
    ["a top-level parameter outside the list", plainCall(1, { feedback: "x" })],
    ["a nested parameter outside the list", { ...plainCall(), envelope: { extra: "x" } }],
    ["a parameter outside the list inside an answer", callWithAnswerAt(1, { note: "x" })],
  ])("is write for %s", (_name, params) => {
    expect(classOf(params)).toBe("write");
  });

  it.each([
    ["absent parameters", undefined],
    ["null", null],
    ["a list", [plainCall()]],
    ["a string", "params"],
  ])("is write for %s, which are not one plain object", (_name, params) => {
    expect(classOf(params)).toBe("write");
  });

  it.each([
    ["an empty object", {}],
    ["an empty answers list", { answers: [] }],
    ["an empty answer", { answers: [{}] }],
    ["an empty option list", { answers: [{ optionIds: [] }] }],
    ["an empty envelope", { envelope: {} }],
  ])("keeps message for %s on the way to plain paths", (_name, params) => {
    expect(classOf(params)).toBe("message");
  });

  it("keeps message for leaves of every JSON kind at plain paths", () => {
    const leaves = {
      itemId: "item-1",
      expectedRevision: 2,
      envelope: { expectedRuntimeFence: null },
    };

    expect(classOf(leaves)).toBe("message");
    expect(classOf({ envelope: { sessionId: true } })).toBe("message");
  });
});

describe("classifyParameters refuses what it cannot read as plain JSON", () => {
  it.each([
    ["a key that spells a nested plain path", { "answers[].questionId": "q1" }],
    ["a key that spells a dotted plain path", { "envelope.sessionId": "s" }],
    ["a key with braces", { "{itemId}": "i" }],
    ["an empty key", { "": "i" }],
    ["an own __proto__ key", JSON.parse('{"__proto__": {"itemId": "i"}}')],
  ])("is write for %s", (_name, params) => {
    expect(classOf(params)).toBe("write");
  });

  it("is write for an accessor property, whose value could change between reads", () => {
    const params = {};
    Object.defineProperty(params, "itemId", { enumerable: true, get: () => "item-1" });

    expect(classOf(params)).toBe("write");
  });

  it("is write for objects that are not plain data, and keeps message for one with no prototype", () => {
    const bare = Object.assign(Object.create(null) as object, { itemId: "item-1" });

    expect(classOf({ itemId: new Date(0) })).toBe("write");
    expect(classOf(Object.assign(new (class Params {})(), { itemId: "i" }))).toBe("write");
    expect(classOf(bare)).toBe("message");
  });

  it.each([
    ["undefined", undefined],
    ["a function", () => "item-1"],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a bigint", BigInt(1)],
  ])("is write for %s at a plain path, which JSON does not carry as itself", (_name, value) => {
    expect(classOf({ itemId: value })).toBe("write");
  });

  it("is write for a hole in a list", () => {
    // biome-ignore lint/suspicious/noSparseArray: the hole is the case under test
    const optionIds = ["option-1", , "option-2"];

    expect(classOf({ answers: [{ questionId: "q1", optionIds }] })).toBe("write");
  });

  it(`reads ${MAX_PARAMETER_DEPTH} levels deep, and is write past them`, () => {
    const atBound = Array.from({ length: MAX_PARAMETER_DEPTH }, () => "a").join(".");
    const pastBound = `${atBound}.a`;

    expect(classifyParameters("message", ruleWith(atBound), nested(MAX_PARAMETER_DEPTH))).toBe(
      "message",
    );
    expect(
      classifyParameters("message", ruleWith(pastBound), nested(MAX_PARAMETER_DEPTH + 1)),
    ).toBe("write");
  });
});

describe("classifyParameters and classifyRpcCall for other rows", () => {
  it("gives every call the stricter class when a rule names no parameter paths", () => {
    const { parameters: _parameters, ...withoutPaths } = rule;

    expect(classifyParameters("message", withoutPaths, plainCall())).toBe("write");
  });

  it("leaves the class of a row without a rule unchanged, whatever the parameters", () => {
    const approval = parseOperationAddress("rpc:agentSession.respondToApproval");

    expect(classifyRpcCall(approval, { anything: [1] }, lookup)).toBe("exec");
    expect(classifyRpcCall(approval, undefined, lookup)).toBe("exec");
  });

  it("leaves an unclassified method unclassified", () => {
    const empty: ClassificationLookup = { lookup: () => undefined, argumentRule: () => rule };

    expect(classifyRpcCall(RESPOND_TO_QUESTION, plainCall(), empty)).toBeUndefined();
  });
});
