import { describe, expect, it } from "vitest";
import {
  type AccountedRun,
  type AnswerAccount,
  AnswerBudget,
  frameAccounts,
  NEVER_REFUSED_CHARACTERS,
} from "../../_shared/answer-budget.js";
import { countedRequestFrameParse, FrameRefusedError } from "./counted-request-frames.js";

const TARGET = "alpha";
const FRAME = '{"id":"1","ok":true,"result":{}}';
/** A budget whose half for one target is the never-refused size. */
const SMALL_BUDGET = 2 * NEVER_REFUSED_CHARACTERS;

/** A run that never closes. */
const OPEN_RUN: AccountedRun = { keep: () => undefined };

/** A parse that records the texts it was handed, standing in for Orca's. */
function recordingParse(): { texts: string[]; parse: (content: string) => unknown } {
  const texts: string[] = [];
  return {
    texts,
    parse: (content) => {
      texts.push(content);
      return JSON.parse(content);
    },
  };
}

/** Runs the counted parse as a socket's message listener would, under this account. */
function parseUnder(account: AnswerAccount | undefined, parse: (content: string) => unknown) {
  return (content: string) =>
    frameAccounts.run({ account }, () => countedRequestFrameParse(parse)(content));
}

describe("countedRequestFrameParse", () => {
  it("charges the frame's length to its socket's account, then hands Orca's parse the same text", () => {
    const budget = new AnswerBudget();
    const account = budget.accountFor({ ...OPEN_RUN }, TARGET);
    const orca = recordingParse();

    const value = parseUnder(account, orca.parse)(FRAME);

    expect({ value, texts: orca.texts, held: budget.heldCharacters }).toEqual({
      value: JSON.parse(FRAME),
      texts: [FRAME],
      held: FRAME.length,
    });
  });

  it.each([
    ["outside any socket's message", false],
    ["on a socket built outside any dial", true],
  ])("refuses a frame %s without parsing it", (_case, isInsideMessage) => {
    const orca = recordingParse();
    const counted = countedRequestFrameParse(orca.parse);

    const parse = isInsideMessage ? parseUnder(undefined, orca.parse) : counted;

    expect(() => parse(FRAME)).toThrow(FrameRefusedError);
    expect(orca.texts).toEqual([]);
  });

  it("refuses a frame the budget refuses, marks its account, and parses nothing", () => {
    const budget = new AnswerBudget(SMALL_BUDGET);
    const account = budget.accountFor({ ...OPEN_RUN }, TARGET);
    const orca = recordingParse();
    const large = JSON.stringify({ text: "x".repeat(NEVER_REFUSED_CHARACTERS) });

    const parsing = () => parseUnder(account, orca.parse)(large);

    expect(parsing).toThrow(FrameRefusedError);
    expect({ texts: orca.texts, refused: account.isRefused, held: budget.heldCharacters }).toEqual({
      texts: [],
      refused: true,
      held: 0,
    });
  });

  it("refuses a frame after its call's account closed, and takes nothing for it", () => {
    const budget = new AnswerBudget();
    const account = budget.accountFor({ ...OPEN_RUN }, TARGET);
    account.close();
    const orca = recordingParse();

    expect(() => parseUnder(account, orca.parse)(FRAME)).toThrow(FrameRefusedError);
    expect({ texts: orca.texts, refused: account.isRefused, held: budget.heldCharacters }).toEqual({
      texts: [],
      refused: false,
      held: 0,
    });
  });

  it("lets Orca's own parse error through, with the frame still charged until the run closes", () => {
    const budget = new AnswerBudget();
    const account = budget.accountFor({ ...OPEN_RUN }, TARGET);
    const broken = "{not json";

    expect(() => parseUnder(account, JSON.parse)(broken)).toThrow(SyntaxError);
    expect({ refused: account.isRefused, held: budget.heldCharacters }).toEqual({
      refused: false,
      held: broken.length,
    });
  });

  it("names no content in its refusal", () => {
    expect(new FrameRefusedError().message).not.toMatch(/\{|"/);
  });
});
