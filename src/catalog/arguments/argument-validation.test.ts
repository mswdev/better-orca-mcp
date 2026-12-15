import { describe, expect, it } from "vitest";
import { BACKEND_REFUSED_COMMANDS, TARGET_SELECTION_FLAG_NAMES } from "../backend-handling.js";
import type { CatalogDocument, CliCommandEntry } from "../catalog-entry.js";
import { createCliCatalog, getCliCatalog } from "../cli-catalog.js";
import { LOCAL_PATH_FLAGS } from "../local-path-flags.js";
import type { ArgumentError } from "./argument-error.js";
import {
  type ArgumentValidation,
  type CatalogCliArguments,
  validateCliArguments,
} from "./argument-validation.js";

const LOCAL = { targetKind: "local" } as const;
const PAIRED = { targetKind: "paired" } as const;
const SECRET = "fake-secret-value-0001";

/** Arguments with the given flags and positionals. */
function args(
  flags: CatalogCliArguments["flags"] = {},
  positionals: readonly string[] = [],
): CatalogCliArguments {
  return { positionals, flags };
}

/** The errors of a refused validation; fails the test when it was accepted. */
function errorsOf(result: ArgumentValidation): readonly ArgumentError[] {
  if (result.ok) {
    throw new Error("expected a refusal");
  }
  return result.errors;
}

/** The codes of a refused validation. */
function codesOf(result: ArgumentValidation): string[] {
  return errorsOf(result).map((error) => error.code);
}

describe("validateCliArguments: commands", () => {
  it("accepts a well-formed call and resolves an alias to its command", () => {
    const result = validateCliArguments(
      "worktree remove",
      args({ worktree: "id:abc", force: true }),
      LOCAL,
    );

    expect(result).toEqual({ ok: true, command: "worktree rm" });
  });

  it("refuses an unknown command without repeating its name", () => {
    const errors = errorsOf(validateCliArguments(`worktree ${SECRET}`, args(), LOCAL));

    expect(errors.map((error) => error.code)).toEqual(["unknown_command"]);
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });

  it("refuses every command the backend always refuses", () => {
    const names = [
      "mcp stdio-bridge",
      "agent-teams-tmux",
      "claude-teams",
      "orchestration approve",
      "pair",
      "serve",
    ];

    const codes = names.map((name) => codesOf(validateCliArguments(name, args(), LOCAL)));

    expect(codes).toEqual(names.map(() => ["always_refused"]));
  });

  it("says why a command is refused whole and what to use instead", () => {
    const approve = errorsOf(validateCliArguments("orchestration approve", args(), LOCAL));
    const pair = errorsOf(validateCliArguments("pair", args(), LOCAL));
    const serve = errorsOf(validateCliArguments("serve", args({ "no-pairing": true }), LOCAL));

    expect(approve[0]?.message).toContain("only through orca_agent_respond");
    expect(approve[0]?.message).toContain("`cli:orchestration deny`");
    expect(pair[0]?.message).toContain("Run `orca pair` on that machine itself");
    expect(serve[0]?.message).toContain("Run `orca serve`");
  });

  it("refuses only the bare pair and serve, never a longer command under them", () => {
    const longer = getCliCatalog()
      .commands.map((command) => command.name)
      .filter((name) => name.startsWith("pair ") || name.startsWith("serve "));

    const refused = longer.filter((name) => {
      const result = validateCliArguments(name, args(), LOCAL);
      return !result.ok && result.errors.some((error) => error.code === "always_refused");
    });

    expect(longer.length).toBeGreaterThan(0);
    expect(refused).toEqual([]);
  });

  it("refuses a command that passes its arguments through unchecked", () => {
    const document = structuredClone(getCliCatalog().document);
    const passthrough = document.cli.commands.find((command) => command.name === "status");
    Object.assign(passthrough ?? {}, { argumentMode: "passthrough" });

    const result = validateCliArguments("status", args(), {
      ...LOCAL,
      catalog: createCliCatalog(document),
    });

    expect(codesOf(result)).toEqual(["not_validatable"]);
  });
});

describe("validateCliArguments: flags", () => {
  it("refuses every target-selection flag, on every target", () => {
    const refused = TARGET_SELECTION_FLAG_NAMES.flatMap((flag) =>
      codesOf(validateCliArguments("worktree create", args({ [flag]: "x" }), LOCAL)),
    );

    expect(refused).toEqual(TARGET_SELECTION_FLAG_NAMES.map(() => "target_selection_flag"));
  });

  it("refuses the flags the backend sets", () => {
    const result = validateCliArguments("worktree list", args({ json: true, full: true }), LOCAL);

    expect(codesOf(result)).toEqual(["backend_owned_flag", "backend_owned_flag"]);
  });

  it("refuses an unknown flag and names it", () => {
    const errors = errorsOf(validateCliArguments("worktree list", args({ colour: "x" }), LOCAL));

    expect(errors).toEqual([
      { code: "unknown_flag", message: "--colour is not a flag of this command.", flag: "colour" },
    ]);
  });

  it("never repeats a malformed flag name", () => {
    const name = `token=${SECRET}`;

    const errors = errorsOf(validateCliArguments("worktree list", args({ [name]: true }), LOCAL));

    expect(errors[0]?.flag).toBeUndefined();
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });

  it("refuses a value given to a switch, without repeating the value", () => {
    const errors = errorsOf(validateCliArguments("worktree rm", args({ force: SECRET }), LOCAL));

    expect(errors.map((error) => error.code)).toEqual(["switch_given_value"]);
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });

  it("refuses a valued flag given no value", () => {
    const result = validateCliArguments("worktree list", args({ limit: true }), LOCAL);

    expect(codesOf(result)).toEqual(["missing_value"]);
  });

  it("refuses a list for a flag that may be given once, and accepts one for a repeatable flag", () => {
    const once = validateCliArguments("worktree list", args({ limit: ["1", "2"] }), LOCAL);
    const repeated = validateCliArguments("bot item add", args({ link: ["a", "b"] }), LOCAL);

    expect(codesOf(once)).toEqual(["repeated_flag"]);
    expect(repeated.ok).toBe(true);
  });
});

describe("validateCliArguments: local-path flags", () => {
  it("refuses every local-path flag off this machine, and accepts it here", () => {
    // A command refused on every call (`serve`) is refused here too; its rows still say what it opens.
    const runnable = LOCAL_PATH_FLAGS.filter(
      (row) => !BACKEND_REFUSED_COMMANDS.includes(row.command),
    );

    const outcomes = runnable.map((row) => ({
      key: `${row.command} --${row.flag}`,
      here: validateCliArguments(row.command, args({ [row.flag]: "a.txt" }), LOCAL).ok,
      paired: codesOf(validateCliArguments(row.command, args({ [row.flag]: "a.txt" }), PAIRED)),
    }));

    const wrong = outcomes.filter(
      (outcome) => !outcome.here || outcome.paired.join() !== "local_path_flag",
    );

    expect(wrong).toEqual([]);
  });

  it("refuses a positional that fills a local-path flag off this machine", () => {
    const paired = errorsOf(validateCliArguments("drive upload", args({}, ["a.txt"]), PAIRED));
    const here = validateCliArguments("drive upload", args({}, ["a.txt"]), LOCAL);

    expect(paired).toEqual([
      {
        code: "local_path_flag",
        message: "Positional 1 fills --path, which opens a file here.",
        position: 0,
      },
    ]);
    expect(here.ok).toBe(true);
  });
});

describe("validateCliArguments: positionals", () => {
  it("refuses an empty positional and one spelled like a flag", () => {
    const result = validateCliArguments("gmail archive", args({}, ["", "--ref"]), LOCAL);

    expect(codesOf(result)).toEqual(["empty_positional", "positional_looks_like_flag"]);
  });

  it("refuses more positionals than the command takes", () => {
    const errors = errorsOf(validateCliArguments("worktree list", args({}, ["x"]), LOCAL));

    expect(errors).toEqual([
      {
        code: "too_many_positionals",
        message: "Positional 1 is more than the command takes.",
        position: 0,
      },
    ]);
  });

  it("accepts any number of positionals for a variadic command", () => {
    const result = validateCliArguments("gmail archive", args({}, ["a", "b", "c"]), LOCAL);

    expect(result).toEqual({ ok: true, command: "gmail archive" });
  });

  it("refuses a positional that fills a flag also given", () => {
    const single = validateCliArguments("gmail read", args({ ref: "b" }, ["a"]), LOCAL);
    const variadic = validateCliArguments("gmail archive", args({ ref: "c" }, ["a", "b"]), LOCAL);

    expect(codesOf(single)).toEqual(["positional_flag_conflict"]);
    expect(codesOf(variadic)).toEqual(["positional_flag_conflict", "positional_flag_conflict"]);
  });

  it("accepts positionals after an alias that Orca resolves to the same command", () => {
    const result = validateCliArguments("calendar rm", args({}, ["event-1"]), LOCAL);

    expect(result).toEqual({ ok: true, command: "calendar delete" });
  });

  it("refuses --from on orchestration send, which the server sets, and keeps it elsewhere", () => {
    const send = validateCliArguments("orchestration send", args({ from: "term_x" }), LOCAL);
    const reply = validateCliArguments("orchestration reply", args({ id: "m", from: "x" }), LOCAL);

    expect(codesOf(send)).toEqual(["backend_owned_flag"]);
    expect(reply.ok).toBe(true);
  });

  it("refuses positionals Orca would hand to an earlier command", () => {
    const catalog = createCliCatalog(documentWithEarlierVariadicParent());

    const result = validateCliArguments("note add", args({}, ["x"]), { ...LOCAL, catalog });

    expect(codesOf(result)).toEqual(["dispatches_elsewhere"]);
  });
});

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
