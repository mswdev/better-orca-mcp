import { describe, expect, it } from "vitest";
import { TERMINAL_HANDLE_PATTERN } from "../../policy/access/operations/orca-identifiers.js";
import type { CatalogDocument, CliCommandEntry } from "../catalog-entry.js";
import type { ClassificationLookup } from "../classification.js";
import { createClassificationLookup, getClassificationLookup } from "../classification-lookup.js";
import { type ArgumentRule, entry } from "../classification-row.js";
import { createCliCatalog, getCliCatalog } from "../cli-catalog.js";
import type { OperationAddress } from "../operation.js";
import { type CallArguments, classifyCall, PLAIN_VALUE_PATTERNS } from "./call-class.js";

const lookup = getClassificationLookup();
const SEND: OperationAddress = { surface: "cli", name: "orchestration send" };
const AGENT_SEND: OperationAddress = { surface: "cli", name: "agent send" };
const HANDLE = "term_00000000-0000-4000-8000-000000000001";
const SESSION = "orca_session_id:00000000-0000-4000-8000-000000000002";
const PLAIN_MAIL = { to: HANDLE, subject: "Status", body: "hello" };

/** A call's arguments with no execution host. */
function call(
  flags: Record<string, unknown> = {},
  positionals: readonly string[] = [],
): CallArguments {
  return { positionals, flags, hasExecutionHost: false };
}

/** A rule that keeps `message` only for `--text`, and is `write` otherwise. */
const TEXT_ONLY: ArgumentRule = {
  plainFlags: [{ name: "text", reason: "The caller's text." }],
  otherFlags: [],
  otherwise: "write",
};

/** A rule like {@link TEXT_ONLY} whose `--text` must be a terminal handle. */
const HANDLE_TEXT_ONLY: ArgumentRule = {
  ...TEXT_ONLY,
  plainFlags: [{ name: "text", reason: "A handle.", plainValue: "terminal-handle" }],
};

/** A rule like {@link TEXT_ONLY} that keeps `message` only for a call that passes `--text`. */
const TEXT_REQUIRED: ArgumentRule = {
  plainFlags: [...TEXT_ONLY.plainFlags, { name: "tag", reason: "A label." }],
  otherFlags: [],
  otherwise: "write",
  requiresOneOf: ["text"],
};

/** A lookup over one row that classes an operation `message` under a rule. */
function lookupWithTextRule(operation: string, argumentRule = TEXT_ONLY): ClassificationLookup {
  return createClassificationLookup([
    entry(operation, "message", { reason: "A test row.", source: "none", argumentRule }),
  ]);
}

/** A document where `note` takes any number of positionals and is registered before `note add`. */
function documentWithEarlierVariadicParent(): CatalogDocument {
  const document = structuredClone(getCliCatalog().document);
  const template = document.cli.commands.find((command) => command.name === "gmail archive");
  const base = template as CliCommandEntry;
  const textFlag = { name: "text", takesValue: true, repeatable: false };
  const parent = { ...base, name: "note", order: 0, positionals: ["text"], flags: [textFlag] };
  const child = { ...parent, name: "note add", order: 1, variadicPositional: false };
  document.cli.commands.push(parent, child);
  return document;
}

describe("classifyCall with the checked-in table", () => {
  it("keeps an automation edit exec unless it replaces the event triggers", () => {
    const edit: OperationAddress = { surface: "cli", name: "automations edit" };

    const renamed = classifyCall(edit, call({ id: "a1", name: "Nightly" }), { lookup });
    const cleared = classifyCall(edit, call({ id: "a1", on: "none" }), { lookup });
    const replaced = classifyCall(edit, call({ id: "a1", on: ["slack.mentioned"] }), { lookup });

    expect([renamed, cleared, replaced]).toEqual(["exec", "destructive", "destructive"]);
  });

  it("keeps a plain orchestration send a message", () => {
    const flags = { ...PLAIN_MAIL, priority: "high", delivery: "queue", "retry-request": "r1" };

    expect(classifyCall(SEND, call(flags), { lookup })).toBe("message");
  });

  it.each([
    ["--interrupt", { interrupt: true }],
    ["--type worker_done", { type: "worker_done", outcome: "succeeded" }],
    ["--body-file", { "body-file": "notes.md" }],
    ["--file", { item: "1", file: ["notes.md"] }],
    ["--payload", { payload: "{}" }],
    ["--from", { from: HANDLE }],
    ["--thread-id", { "thread-id": "msg_1" }],
    ["a flag Orca adds after the pin", { "new-flag": "x" }],
  ])("classes an orchestration send with %s as write", (_label, extra) => {
    expect(classifyCall(SEND, call({ ...PLAIN_MAIL, ...extra }), { lookup })).toBe("write");
  });

  it.each([
    ["a terminal handle Orca issues", HANDLE],
    ["a terminal handle of hex digits", "term_0123456789abcdef0123456789abcdef"],
  ])("keeps a send to %s a message", (_label, to) => {
    expect(classifyCall(SEND, call({ ...PLAIN_MAIL, to }), { lookup })).toBe("message");
  });

  it.each([
    ["a Dispatch, which can start a finished worker's follow-up", "dispatch:ctx_1"],
    ["a bot", "bot:helper"],
    ["a Run", "run:run_1"],
    ["a group", "@all"],
    ["an agent session", SESSION],
    ["a terminal handle with a trailing newline", `${HANDLE}\n`],
    ["a bare term_ prefix", "term_"],
    ["two recipients", [HANDLE, HANDLE]],
    ["a bare switch", true],
  ])("classes a send to %s as write", (_label, to) => {
    expect(classifyCall(SEND, call({ ...PLAIN_MAIL, to }), { lookup })).toBe("write");
  });

  it("classes a call whose arguments are not known with the stricter class", () => {
    expect(classifyCall(SEND, undefined, { lookup })).toBe("write");
  });

  it("classes a call that names an execution host with the stricter class", () => {
    const args = { ...call(PLAIN_MAIL), hasExecutionHost: true };

    expect(classifyCall(SEND, args, { lookup })).toBe("write");
  });

  it("reads the flags agent send's positionals fill", () => {
    expect(classifyCall(AGENT_SEND, call({}, [SESSION, "Run the tests"]), { lookup })).toBe(
      "message",
    );
    expect(classifyCall(AGENT_SEND, call({ now: true }, [SESSION, "Now"]), { lookup })).toBe(
      "write",
    );
  });

  it.each([
    ["more positionals than the command takes", call({}, [SESSION, "a", "b"])],
    ["a positional spelled like a flag", call({}, ["--now"])],
    ["an empty positional", call({}, [""])],
    ["a positional and a flag with the same name", call({ id: SESSION }, [SESSION])],
  ])("classes agent send with %s with the stricter class", (_label, args) => {
    expect(classifyCall(AGENT_SEND, args, { lookup })).toBe("write");
  });
});

describe("classifyCall with other sources", () => {
  it("leaves operations without a rule, and unclassified ones, as the lookup has them", () => {
    const sources = {
      lookup: createClassificationLookup([
        entry("cli:worktree list", "read", { reason: "A test row.", source: "none" }),
      ]),
    };
    const list: OperationAddress = { surface: "cli", name: "worktree list" };
    const unknown: OperationAddress = { surface: "cli", name: "not a command" };

    expect(classifyCall(list, call({ anything: true }), sources)).toBe("read");
    expect(classifyCall(unknown, call(), sources)).toBeUndefined();
  });

  it("gives an rpc operation with a rule the stricter class", () => {
    const rpc: OperationAddress = { surface: "rpc", name: "note.add" };

    const operationClass = classifyCall(rpc, call({ text: "x" }), {
      lookup: lookupWithTextRule("rpc:note.add"),
    });

    expect(operationClass).toBe("write");
  });

  it("gives positionals of a command missing from the catalog the stricter class", () => {
    const missing: OperationAddress = { surface: "cli", name: "note" };
    const sources = { lookup: lookupWithTextRule("cli:note") };

    expect(classifyCall(missing, call({ text: "x" }), sources)).toBe("message");
    expect(classifyCall(missing, call({}, ["x"]), sources)).toBe("write");
  });

  it("maps every extra positional of a variadic command to its last name", () => {
    const catalog = createCliCatalog(documentWithEarlierVariadicParent());
    const note: OperationAddress = { surface: "cli", name: "note" };

    const operationClass = classifyCall(note, call({}, ["one", "two"]), {
      lookup: lookupWithTextRule("cli:note"),
      catalog,
    });

    expect(operationClass).toBe("message");
  });

  it("checks the value a positional fills against the flag's kind", () => {
    const catalog = createCliCatalog(documentWithEarlierVariadicParent());
    const note: OperationAddress = { surface: "cli", name: "note" };
    const sources = { lookup: lookupWithTextRule("cli:note", HANDLE_TEXT_ONLY), catalog };

    expect(classifyCall(note, call({}, [HANDLE]), sources)).toBe("message");
    expect(classifyCall(note, call({}, [HANDLE, "dispatch:ctx_1"]), sources)).toBe("write");
  });

  it("gives positionals of a command that takes none the stricter class", () => {
    const list: OperationAddress = { surface: "cli", name: "worktree list" };
    const sources = { lookup: lookupWithTextRule("cli:worktree list") };

    expect(classifyCall(list, call({}, ["x"]), sources)).toBe("write");
  });

  it("matches a terminal handle exactly as the policy layer does", () => {
    expect(PLAIN_VALUE_PATTERNS["terminal-handle"]).toEqual(TERMINAL_HANDLE_PATTERN);
  });

  it("takes only the exact word conversation as a conversation scope", () => {
    const pattern = PLAIN_VALUE_PATTERNS["conversation-scope"];

    const matches = ["conversation", "all", "Conversation", " conversation", "conversations", ""];

    expect(matches.map((value) => pattern.test(value))).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("keeps the class only for a call that passes a flag the rule requires", () => {
    const note: OperationAddress = { surface: "cli", name: "note" };
    const sources = { lookup: lookupWithTextRule("cli:note", TEXT_REQUIRED) };

    const required = classifyCall(note, call({ text: "x", tag: "y" }), sources);
    const without = classifyCall(note, call({ tag: "y" }), sources);
    const none = classifyCall(note, call({}), sources);

    expect([required, without, none]).toEqual(["message", "write", "write"]);
  });

  it("does not count a required flag given as an empty list, which renders no token", () => {
    const note: OperationAddress = { surface: "cli", name: "note" };
    const sources = { lookup: lookupWithTextRule("cli:note", TEXT_REQUIRED) };

    const empty = classifyCall(note, call({ text: [], tag: "y" }), sources);
    const listed = classifyCall(note, call({ text: ["x"], tag: "y" }), sources);

    expect([empty, listed]).toEqual(["write", "message"]);
  });

  it("counts a required flag a positional fills", () => {
    const catalog = createCliCatalog(documentWithEarlierVariadicParent());
    const note: OperationAddress = { surface: "cli", name: "note" };
    const sources = { lookup: lookupWithTextRule("cli:note", TEXT_REQUIRED), catalog };

    expect(classifyCall(note, call({}, ["x"]), sources)).toBe("message");
  });

  it("gives positionals Orca would hand to another command the stricter class", () => {
    const catalog = createCliCatalog(documentWithEarlierVariadicParent());
    const noteAdd: OperationAddress = { surface: "cli", name: "note add" };

    const operationClass = classifyCall(noteAdd, call({}, ["x"]), {
      lookup: lookupWithTextRule("cli:note add"),
      catalog,
    });

    expect(operationClass).toBe("write");
  });
});
