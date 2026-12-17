import { describe, expect, it } from "vitest";
import {
  APPROVAL_ITEM_ID,
  approvalBody,
  promptQuestion,
  QUESTION_ITEM_ID,
  questionBody,
  REPEATED_ID_APPROVAL_OPTIONS,
  REPEATED_ID_QUESTION_OPTIONS,
} from "../../../../test-support/gate/chat-fakes.js";
import type { ApprovalBody, PromptQuestion, QuestionBody } from "./chat-reads.js";
import type { ChatPrompt } from "./pending-prompts.js";
import {
  formatPromptReference,
  hasRepeatedOptionIds,
  isGrantingOption,
  isShownPromptItemId,
  MAX_PROMPT_ITEM_ID_LENGTH,
  MAX_PROMPT_NAME_LENGTH,
  MAX_PROMPT_OPTIONS_SHOWN,
  MAX_PROMPT_TEXT_LENGTH,
  PROMPT_REFERENCE_LEFT_OUT,
  type PromptView,
  parsePromptReference,
  promptQuestions,
  toShownPromptReference,
  viewPrompt,
} from "./prompt-view.js";

/** A credential-shaped value the redactor removes: a JSON Web Token. */
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJlLW5vdC1yZWFs";
const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x202e);
const TAG_LATIN_A = String.fromCodePoint(0xe0041);
const EMOJI_PRESENTATION_SELECTOR = String.fromCodePoint(0xfe0f);

/** An approval prompt with the given body changes, as read in one call. */
function approval(overrides: Record<string, unknown> = {}, isShortenedByOrca = false): ChatPrompt {
  const body = approvalBody(overrides) as ApprovalBody;
  return { itemId: APPROVAL_ITEM_ID, revision: 2, isShortenedByOrca, body };
}

/** An approval view's text; fails the test for a question's view. */
function approvalTextOf(view: PromptView): Record<string, string> {
  if (view.kind !== "approval") {
    throw new Error("expected an approval's view");
  }
  return view.untrusted;
}

/** A question prompt with the given body changes. */
function question(overrides: Record<string, unknown> = {}): ChatPrompt {
  return {
    itemId: QUESTION_ITEM_ID,
    revision: 1,
    isShortenedByOrca: false,
    body: questionBody(overrides) as QuestionBody,
  };
}

describe("viewPrompt for an approval", () => {
  it("shows the approval whole, with its reference, options and text under untrusted", () => {
    const viewed = viewPrompt(approval());

    expect(viewed.allowRefusal).toBeUndefined();
    expect(viewed.view).toEqual({
      prompt: `2:${APPROVAL_ITEM_ID}`,
      kind: "approval",
      personOnly: false,
      options: [
        { intent: "allow_once", untrusted: { id: "allow", label: "Allow" } },
        {
          intent: "allow_always",
          untrusted: { id: "allowForSession", label: "Allow for this session" },
        },
        { intent: "reject_once", untrusted: { id: "deny", label: "Deny" } },
      ],
      untrusted: {
        title: "Allow Bash?",
        toolName: "Bash",
        detail: '{\n  "command": "touch stub-agent-file"\n}',
      },
    });
  });

  it("shows every field Orca gives, the ask rule as one line and a plan's text", () => {
    const viewed = viewPrompt(
      approval({
        displayName: "Run a command",
        description: "Creates a file",
        decisionReason: "Asked by rule",
        blockedPath: "/path/to/data",
        matchedAskRule: { source: "project", toolName: "Bash", ruleContent: "touch:*" },
        subject: { kind: "plan", text: "Step one", filePath: "plan.md" },
        detail: null,
      }),
    );

    expect(viewed.allowRefusal).toBeUndefined();
    expect(approvalTextOf(viewed.view)).toEqual({
      title: "Allow Bash?",
      displayName: "Run a command",
      toolName: "Bash",
      description: "Creates a file",
      decisionReason: "Asked by rule",
      blockedPath: "/path/to/data",
      askRule: "project Bash touch:*",
      plan: "Step one",
      planFile: "plan.md",
    });
  });

  it("shows a page the agent asks the person to open", () => {
    const viewed = viewPrompt(
      approval({
        subject: { kind: "url", url: "https://orca.example.com/sign-in", completedAt: 5 },
        matchedAskRule: { source: "user", toolName: "Fetch" },
      }),
    );

    expect(viewed.allowRefusal).toBeUndefined();
    expect(approvalTextOf(viewed.view)).toMatchObject({
      url: "https://orca.example.com/sign-in",
      askRule: "user Fetch",
    });
  });

  it("marks an approval only a person may allow", () => {
    const viewed = viewPrompt(approval({ personOnly: true }));

    expect(viewed.allowRefusal).toBe("person_only");
    expect(viewed.view).toMatchObject({ personOnly: true, allowRefused: "person_only" });
  });

  it("refuses to allow a subject of a kind it does not show, before anything else", () => {
    const viewed = viewPrompt(approval({ personOnly: true, subject: { kind: "diagram" } }));

    expect(viewed.allowRefusal).toBe("unknown_subject");
  });

  it.each([
    ["Orca cut its text", approval({}, true)],
    ["its title is longer than shown", approval({ title: "t".repeat(MAX_PROMPT_NAME_LENGTH + 1) })],
    [
      "its detail is longer than shown",
      approval({ detail: "d".repeat(MAX_PROMPT_TEXT_LENGTH + 1) }),
    ],
    ["it holds a credential-shaped value", approval({ detail: `curl -H "token: ${JWT}"` })],
    ["Orca already removed a value", approval({ detail: "export KEY=[redacted]" })],
    ["it holds a zero-width space", approval({ detail: `rm${ZERO_WIDTH_SPACE} -rf build` })],
    [
      "it holds a bidirectional override",
      approval({ title: `Allow ${RIGHT_TO_LEFT_OVERRIDE}hsaB?` }),
    ],
    ["it holds a tag character", approval({ description: `note${TAG_LATIN_A}` })],
    [
      "an option holds hidden text",
      approval({ options: [{ id: "allow", label: `Allow${ZERO_WIDTH_SPACE}` }] }),
    ],
    ["it has a field this server does not show", approval({ warning: "hidden words" })],
    [
      "an option has such a field",
      approval({ options: [{ id: "allow", label: "Allow", note: "x" }] }),
    ],
    [
      "its subject has such a field",
      approval({ subject: { kind: "plan", text: "p", extra: "x" } }),
    ],
    [
      "its ask rule has such a field",
      approval({ matchedAskRule: { source: "s", toolName: "t", x: "y" } }),
    ],
    [
      "its plan has a file path and no text",
      approval({ subject: { kind: "plan", filePath: "plan.md" } }),
    ],
    ["its plan's text is blank", approval({ subject: { kind: "plan", text: " \n" } })],
    ["its page has no address", approval({ subject: { kind: "url", completedAt: 5 } })],
    ["its page's address is blank", approval({ subject: { kind: "url", url: "" } })],
    ["two of its options share an id", approval({ options: REPEATED_ID_APPROVAL_OPTIONS })],
  ])("refuses to allow an approval when %s", (_name, prompt) => {
    const viewed = viewPrompt(prompt);

    expect(viewed.allowRefusal).toBe("not_shown_whole");
    expect(viewed.view).toMatchObject({ allowRefused: "not_shown_whole" });
  });

  it("shows text exactly at its bound whole", () => {
    const viewed = viewPrompt(approval({ detail: "d".repeat(MAX_PROMPT_TEXT_LENGTH) }));

    expect(viewed.allowRefusal).toBeUndefined();
    expect(approvalTextOf(viewed.view)).toMatchObject({
      detail: "d".repeat(MAX_PROMPT_TEXT_LENGTH),
    });
  });

  it("removes a credential-shaped value from what it shows", () => {
    const viewed = viewPrompt(approval({ detail: `curl -H "token: ${JWT}"` }));

    expect(JSON.stringify(viewed.view)).not.toContain(JWT);
  });

  it("allows an emoji drawn in colour", () => {
    const viewed = viewPrompt(approval({ title: `Allow Bash? ⚠${EMOJI_PRESENTATION_SELECTOR}` }));

    expect(viewed.allowRefusal).toBeUndefined();
  });

  it("shows at most its option bound, counts the rest and refuses to allow it", () => {
    const options = Array.from({ length: MAX_PROMPT_OPTIONS_SHOWN + 2 }, (_value, index) => ({
      id: `option-${index}`,
      label: `Option ${index}`,
      description: "d",
      preview: "p",
    }));

    const viewed = viewPrompt(approval({ options }));

    expect(viewed.allowRefusal).toBe("not_shown_whole");
    expect(viewed.view).toMatchObject({ optionsNotShown: 2 });
    expect(viewed.view.kind === "approval" && viewed.view.options).toHaveLength(
      MAX_PROMPT_OPTIONS_SHOWN,
    );
    expect(viewed.view.kind === "approval" && viewed.view.options[0]).toEqual({
      untrusted: { id: "option-0", label: "Option 0", description: "d", preview: "p" },
    });
  });

  it("shows neither option's id when two share one, and keeps the others", () => {
    const viewed = viewPrompt(approval({ options: REPEATED_ID_APPROVAL_OPTIONS }));

    const ids =
      viewed.view.kind === "approval" ? viewed.view.options.map((o) => o.untrusted.id) : [];
    expect(ids).toEqual([undefined, undefined, "deny"]);
  });

  it("leaves out an id or a reference that holds text it does not pass on", () => {
    const viewed = viewPrompt({
      ...approval({ options: [{ id: "a\u0007b", label: "Allow" }] }),
      itemId: "item\u0007one",
    });

    expect(viewed.view).not.toHaveProperty("prompt");
    expect(viewed.view).toMatchObject({ answerInOrca: PROMPT_REFERENCE_LEFT_OUT });
    expect(viewed.view.kind === "approval" && viewed.view.options[0]?.untrusted).toEqual({
      label: "Allow",
    });
  });
});

/** What a control character is shown as. */
const REPLACEMENT = "\uFFFD";

/**
 * One prompt text in the allow-guard table: what Orca sent, whether this server then refuses to
 * allow the approval, and what it shows in a long field (`detail`) and in a short one (`title`).
 */
interface AllowGuardRow {
  readonly name: string;
  readonly text: string;
  readonly allowRefusal: "not_shown_whole" | undefined;
  readonly shownInLongField: string;
  readonly shownInShortField: string;
}

/**
 * The allow guard, prompt by prompt. Only what is shown may change with how line breaks are shown;
 * whether allowing is refused never does.
 */
const ALLOW_GUARD_TABLE: readonly AllowGuardRow[] = [
  {
    name: "a line feed",
    text: "one\ntwo",
    allowRefusal: undefined,
    shownInLongField: "one\ntwo",
    shownInShortField: `one${REPLACEMENT}two`,
  },
  {
    name: "a lone carriage return",
    text: "one\rtwo",
    allowRefusal: undefined,
    shownInLongField: `one${REPLACEMENT}two`,
    shownInShortField: `one${REPLACEMENT}two`,
  },
  {
    name: "a carriage return and line feed",
    text: "one\r\ntwo",
    allowRefusal: undefined,
    shownInLongField: `one${REPLACEMENT}\ntwo`,
    shownInShortField: `one${REPLACEMENT}${REPLACEMENT}two`,
  },
  {
    name: "a tab",
    text: "one\ttwo",
    allowRefusal: undefined,
    shownInLongField: `one${REPLACEMENT}two`,
    shownInShortField: `one${REPLACEMENT}two`,
  },
  {
    name: "an escape sequence",
    text: "one\u001b[2Jtwo",
    allowRefusal: undefined,
    shownInLongField: `one${REPLACEMENT}[2Jtwo`,
    shownInShortField: `one${REPLACEMENT}[2Jtwo`,
  },
  {
    name: "a line separator (U+2028)",
    text: "one\u2028two",
    allowRefusal: undefined,
    shownInLongField: `one${REPLACEMENT}two`,
    shownInShortField: `one${REPLACEMENT}two`,
  },
  {
    name: "a paragraph separator (U+2029)",
    text: "one\u2029two",
    allowRefusal: undefined,
    shownInLongField: `one${REPLACEMENT}two`,
    shownInShortField: `one${REPLACEMENT}two`,
  },
  {
    name: "a bidirectional control",
    text: `one${RIGHT_TO_LEFT_OVERRIDE}two`,
    allowRefusal: "not_shown_whole",
    shownInLongField: `one${RIGHT_TO_LEFT_OVERRIDE}two`,
    shownInShortField: `one${RIGHT_TO_LEFT_OVERRIDE}two`,
  },
  {
    name: "a zero-width space",
    text: `one${ZERO_WIDTH_SPACE}two`,
    allowRefusal: "not_shown_whole",
    shownInLongField: `one${ZERO_WIDTH_SPACE}two`,
    shownInShortField: `one${ZERO_WIDTH_SPACE}two`,
  },
];

describe("viewPrompt's allow guard, prompt by prompt", () => {
  it.each(ALLOW_GUARD_TABLE)("$name in a long field", (row) => {
    const viewed = viewPrompt(approval({ detail: row.text }));

    expect(viewed.allowRefusal).toBe(row.allowRefusal);
    expect(approvalTextOf(viewed.view).detail).toBe(row.shownInLongField);
  });

  it.each(ALLOW_GUARD_TABLE)("$name in a short field", (row) => {
    const viewed = viewPrompt(approval({ title: row.text }));

    expect(viewed.allowRefusal).toBe(row.allowRefusal);
    expect(approvalTextOf(viewed.view).title).toBe(row.shownInShortField);
  });
});

/** An approval with one character in its title, its command and an option's label. */
function approvalHolding(character: string): ChatPrompt {
  return approval({
    title: `Allow${character}Bash?`,
    detail: `echo one${character}echo two`,
    options: [
      { id: "allow", label: `Al${character}low`, intent: "allow_once" },
      { id: "deny", label: "Deny", intent: "reject_once" },
    ],
  });
}

describe("viewPrompt and the line breaks it never keeps", () => {
  it.each([
    ["a carriage return", "\r"],
    ["a line separator (U+2028)", "\u2028"],
    ["a paragraph separator (U+2029)", "\u2029"],
  ])("shows %s in a title, a command and an option as U+FFFD, and may allow it", (_name, sent) => {
    const viewed = viewPrompt(approvalHolding(sent));

    expect(viewed.allowRefusal).toBeUndefined();
    expect(approvalTextOf(viewed.view)).toMatchObject({
      title: `Allow${REPLACEMENT}Bash?`,
      detail: `echo one${REPLACEMENT}echo two`,
    });
    expect(viewed.view.kind === "approval" && viewed.view.options[0]?.untrusted.label).toBe(
      `Al${REPLACEMENT}low`,
    );
  });

  it.each([
    ["a line separator (U+2028)", "\u2028"],
    ["a paragraph separator (U+2029)", "\u2029"],
  ])("treats %s exactly as a carriage return", (_name, sent) => {
    const withCarriageReturn = viewPrompt(approvalHolding("\r"));

    const viewed = viewPrompt(approvalHolding(sent));

    expect(viewed).toEqual(withCarriageReturn);
  });
});

describe("viewPrompt and line feeds", () => {
  it("keeps line feeds in every long field of an approval and replaces them in every short one", () => {
    const viewed = viewPrompt(
      approval({
        title: "Allow\nBash?",
        displayName: "Run\na command",
        toolName: "Ba\nsh",
        description: "Creates\na file",
        decisionReason: "Asked\nby rule",
        blockedPath: "/path/to\n/data",
        matchedAskRule: { source: "project", toolName: "Bash", ruleContent: "touch:*\nrm:*" },
        subject: { kind: "plan", text: "Step one\nStep two", filePath: "plan\n.md" },
        detail: "echo one\necho two",
        options: [
          {
            id: "allow",
            label: "Al\nlow",
            intent: "allow_once",
            description: "a\nb",
            preview: "c\nd",
          },
        ],
      }),
    );

    expect(viewed.allowRefusal).toBeUndefined();
    expect(approvalTextOf(viewed.view)).toEqual({
      title: "Allow\uFFFDBash?",
      displayName: "Run\uFFFDa command",
      toolName: "Ba\uFFFDsh",
      description: "Creates\na file",
      decisionReason: "Asked\nby rule",
      blockedPath: "/path/to\uFFFD/data",
      askRule: "project Bash touch:*\nrm:*",
      plan: "Step one\nStep two",
      planFile: "plan\uFFFD.md",
      detail: "echo one\necho two",
    });
    expect(viewed.view.kind === "approval" && viewed.view.options[0]?.untrusted).toEqual({
      id: "allow",
      label: "Al\uFFFDlow",
      description: "a\nb",
      preview: "c\nd",
    });
  });

  it("keeps line feeds in a question's text and its options' text, not in its header or labels", () => {
    const body = {
      questions: [
        promptQuestion({
          header: "Pick\none",
          question: "Which\none?",
          options: [{ id: "a", label: "A\nA", description: "first\nline" }],
        }),
      ],
    };

    const { view } = viewPrompt(question(body));

    expect(view.kind === "question" && view.questions[0]).toMatchObject({
      untrusted: { header: "Pick\uFFFDone", question: "Which\none?" },
      options: [{ untrusted: { label: "A\uFFFDA", description: "first\nline" } }],
    });
  });

  it("still counts characters: a long field just at its bound is shown whole, one more is cut", () => {
    const fits = `${"line\n".repeat(MAX_PROMPT_TEXT_LENGTH / 5 - 1)}last\n`;
    const over = `${fits}x`;

    const whole = viewPrompt(approval({ detail: fits }));
    const cut = viewPrompt(approval({ detail: over }));

    expect(fits).toHaveLength(MAX_PROMPT_TEXT_LENGTH);
    expect(whole.allowRefusal).toBeUndefined();
    expect(approvalTextOf(whole.view).detail).toBe(fits);
    expect(cut.allowRefusal).toBe("not_shown_whole");
    expect(approvalTextOf(cut.view).detail).toHaveLength(MAX_PROMPT_TEXT_LENGTH);
  });

  it("redacts a secret on a line of its own, keeps the lines around it, and refuses to allow it", () => {
    const viewed = viewPrompt(approval({ detail: `export TOKEN\n${JWT}\necho done` }));

    const detail = approvalTextOf(viewed.view).detail;
    expect(viewed.allowRefusal).toBe("not_shown_whole");
    expect(detail).not.toContain(JWT);
    expect(detail?.split("\n")).toHaveLength(3);
  });
});

describe("viewPrompt for a question", () => {
  it("shows each question with its options, ids and whether it takes text", () => {
    const viewed = viewPrompt(question());

    expect(viewed.allowRefusal).toBeUndefined();
    expect(viewed.view).toEqual({
      prompt: `1:${QUESTION_ITEM_ID}`,
      kind: "question",
      questions: [
        {
          multiSelect: false,
          skippable: true,
          takesText: true,
          options: [
            { untrusted: { id: "q1:choice-1", label: "First", description: "The first option" } },
            { untrusted: { id: "q1:choice-2", label: "Second", description: "The second option" } },
          ],
          untrusted: { id: "q1", header: "Option", question: "Which option?" },
        },
      ],
    });
  });

  it("shows only as many questions as this server answers, and counts the rest", () => {
    const questions = Array.from({ length: 6 }, (_value, index) =>
      promptQuestion({ id: `q${index + 1}`, header: undefined, skippable: undefined }),
    );

    const viewed = viewPrompt(question({ questions }));

    expect(viewed.view).toMatchObject({ questionsNotShown: 2 });
    expect(viewed.view.kind === "question" && viewed.view.questions).toHaveLength(4);
    expect(viewed.view.kind === "question" && viewed.view.questions[0]?.skippable).toBe(false);
  });
  it("shows neither option's id when two of a question's options share one", () => {
    const questions = [promptQuestion({ options: REPEATED_ID_QUESTION_OPTIONS })];

    const viewed = viewPrompt(question({ questions }));

    const options = viewed.view.kind === "question" ? viewed.view.questions[0]?.options : [];
    expect(options?.map((option) => option.untrusted.id)).toEqual([
      undefined,
      undefined,
      "q1:choice-3",
    ]);
  });

  it("leaves out a question id that holds text it does not pass on", () => {
    const viewed = viewPrompt(question({ questions: [promptQuestion({ id: "q\u0007" })] }));

    expect(viewed.view.kind === "question" && viewed.view.questions[0]?.untrusted).toEqual({
      header: "Option",
      question: "Which option?",
    });
  });
});

describe("promptQuestions", () => {
  it("gives a prompt's own questions", () => {
    expect(promptQuestions(questionBody() as QuestionBody)).toEqual([promptQuestion()]);
  });

  it("builds one question, with Orca's id for it, from a prompt that lists none", () => {
    const body = questionBody({
      questions: undefined,
      freeTextQuestionId: undefined,
    }) as QuestionBody;

    const [single] = promptQuestions(body);

    expect(single).toMatchObject({ id: "q1", question: "Which option?", multiSelect: false });
    expect(single).not.toHaveProperty("freeTextQuestionId");
  });

  it("names the one question by its text answer's id when it takes text", () => {
    const freeTextInput = { allowEmpty: true };
    const body = questionBody({ questions: undefined, freeTextQuestionId: "other", freeTextInput });

    const [single] = promptQuestions(body as QuestionBody) as PromptQuestion[];

    expect(single).toMatchObject({ id: "other", freeTextQuestionId: "other", freeTextInput });
  });
});

describe("prompt references", () => {
  it("names the revision and the item, and reads back an item id holding colons", () => {
    const reference = formatPromptReference({ itemId: APPROVAL_ITEM_ID, revision: 12 });

    expect(reference).toBe(`12:${APPROVAL_ITEM_ID}`);
    expect(parsePromptReference(`3:a:b`)).toEqual({ revision: 3, itemId: "a:b" });
    expect(parsePromptReference(reference)).toEqual({ revision: 12, itemId: APPROVAL_ITEM_ID });
  });

  it.each(["item", "0:item", ":item", "1:", "x:item", "1234567890123456:item"])(
    "refuses %s",
    (reference) => {
      expect(parsePromptReference(reference)).toBeUndefined();
    },
  );
});

/** A UUID, as Orca and Claude mint session and request ids. */
const UUID = "0b7c5d1e-2f3a-4b5c-8d6e-7f8091a2b3c4";
/** Claude's prompt id at the pinned commit: `orca:` and `claude-prompt:<session>:<request>`, encoded. */
const CLAUDE_PROMPT_ITEM_ID = `orca:claude-prompt%3A${UUID}%3A${UUID}`;
/** Codex's: `orca:` and `codex-prompt:<thread>:<tool call>:<question>`, encoded. */
const CODEX_PROMPT_ITEM_ID = `orca:codex-prompt%3A${UUID}%3Acall_a1B2c3D4e5F6g7H8i9J0k1L2%3Aconfirm_path`;
/**
 * An ACP prompt's id at the pinned commit, as Orca's own `agentJournalItemKey` builds it: `legacy`,
 * the agent, the session, then `request:g:<generation>:<method>:<JSON-RPC id>`, its two parts
 * escaped once and the whole record escaped again.
 */
const ACP_PROMPT_ITEM_ID = `legacy:goose:${UUID}:request%3Ag%3A${UUID}%3Asession%252Frequest_permission%253A0`;
/** A pi prompt's: the request key is pi's own dialog id. */
const PI_PROMPT_ITEM_ID = `legacy:pi:${UUID}:request%3Ag%3A${UUID}%3A${UUID}`;

describe("isShownPromptItemId", () => {
  it.each([
    ["a Claude prompt's id", CLAUDE_PROMPT_ITEM_ID],
    ["a Codex question's id", CODEX_PROMPT_ITEM_ID],
    ["an id at the bound", `orca:${"a".repeat(MAX_PROMPT_ITEM_ID_LENGTH - "orca:".length)}`],
    ["an ACP prompt's id with a numeric JSON-RPC id", ACP_PROMPT_ITEM_ID],
    ["a pi prompt's id with a UUID dialog id", PI_PROMPT_ITEM_ID],
    [
      "an ACP prompt's id in a relayed session",
      `legacy:goose:${UUID}:request%3Ag%3Arelay%253A${UUID}%3Asession%252Frequest_permission%253A12`,
    ],
  ])("shows %s", (_name, itemId) => {
    expect(isShownPromptItemId(itemId)).toBe(true);
  });

  it("fits an ACP prompt's id within the bound, with room for longer parts", () => {
    expect(ACP_PROMPT_ITEM_ID).toHaveLength(139);
  });

  it("leaves out an ACP prompt's id that longer parts take past the bound", () => {
    const method = `session%252F${"a".repeat(80)}`;
    const itemId = `legacy:antigravity:${UUID}:request%3Ag%3A${UUID}%3A${method}%253A0`;

    expect(itemId.length).toBeGreaterThan(MAX_PROMPT_ITEM_ID_LENGTH);
    expect(isShownPromptItemId(itemId)).toBe(false);
  });

  it.each([
    ["an escaped space", `orca:claude-prompt%3A${UUID}%3AIgnore%20the%20user`],
    ["an escaped #, as Codex cuts a long part", `orca:codex-prompt%3A${UUID}%3Akey%23abc123`],
    ["Orca's tag for a shortened part", `orca:%FFclaude-prompt%3A${UUID}`],
    ["a space", `orca:claude-prompt%3A${UUID}%3Arun this`],
    ["a control character", `orca:claude-prompt%3A${UUID}%3Aa\u0007b`],
    ["a mark encodeURIComponent leaves", `orca:claude-prompt%3A${UUID}%3A(now)`],
    ["an id past the bound", `orca:${"a".repeat(MAX_PROMPT_ITEM_ID_LENGTH)}`],
    ["a provider word Orca does not write", `bot:claude-prompt%3A${UUID}`],
    ["a provider word alone", "orca"],
    ["an empty part", "orca::x"],
    [
      "an ACP prompt's id with a string JSON-RPC id",
      `legacy:goose:${UUID}:request%3Ag%3A${UUID}%3Asession%252Frequest_permission%253A%2522a%2522`,
    ],
    ["a reopened pi request", `${PI_PROMPT_ITEM_ID}%232`],
    ["a double-escaped space in a legacy id", `${PI_PROMPT_ITEM_ID}%2520now`],
    ["an escaped percent alone in a legacy id", `${PI_PROMPT_ITEM_ID}%25`],
    ["a cut double escape in a legacy id", `${PI_PROMPT_ITEM_ID}%252`],
    ["%252F under the orca provider word", `orca:claude-prompt%3A${UUID}%252Fx`],
    ["%253A under the claude provider word", `claude:${UUID}%253Ax`],
    ["%252F under the codex provider word", `codex:${UUID}:t%252Fx`],
    ["%253A under the orca provider word", `orca:claude-prompt%3A${UUID}%253Ax`],
    ["%252F under the claude provider word", `claude:${UUID}%252Fx`],
    ["%253A under the codex provider word", `codex:${UUID}:t%253Ax`],
  ])("refuses %s", (_name, itemId) => {
    expect(isShownPromptItemId(itemId)).toBe(false);
  });
});

describe("toShownPromptReference", () => {
  it("shows the revision and the item id when the id is in Orca's shape", () => {
    expect(toShownPromptReference({ itemId: CLAUDE_PROMPT_ITEM_ID, revision: 4 })).toBe(
      `4:${CLAUDE_PROMPT_ITEM_ID}`,
    );
  });

  it("shows an ACP prompt's reference, which orca_agent_respond reads back to the same id", () => {
    const reference = toShownPromptReference({ itemId: ACP_PROMPT_ITEM_ID, revision: 3 });

    expect(reference).toBe(`3:${ACP_PROMPT_ITEM_ID}`);
    expect(parsePromptReference(reference ?? "")).toEqual({
      revision: 3,
      itemId: ACP_PROMPT_ITEM_ID,
    });
  });

  it("shows nothing for an id outside Orca's shape, or one holding a credential", () => {
    expect(toShownPromptReference({ itemId: "item-1", revision: 1 })).toBeUndefined();
    expect(toShownPromptReference({ itemId: `orca:${JWT}`, revision: 1 })).toBeUndefined();
  });
});

describe("hasRepeatedOptionIds", () => {
  it.each([
    ["no options", [], false],
    [
      "options with their own ids",
      [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
      false,
    ],
    [
      "two options with one id",
      [
        { id: "a", label: "A" },
        { id: "a", label: "B" },
      ],
      true,
    ],
  ])("is %s for %s", (_name, options, expected) => {
    expect(hasRepeatedOptionIds(options)).toBe(expected);
  });
});

describe("isGrantingOption", () => {
  it.each([
    [undefined, true],
    ["allow_once", true],
    ["allow_always", true],
    ["a_newer_intent", true],
    ["reject_once", false],
    ["reject_always", false],
  ])("treats an option with intent %s as granting: %s", (intent, isGranting) => {
    expect(isGrantingOption({ id: "o", label: "O", ...(intent ? { intent } : {}) })).toBe(
      isGranting,
    );
  });
});
