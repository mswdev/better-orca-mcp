import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import type { CallContext } from "../../_shared/error-shaping.js";
import { isOrcaBackendError } from "../../errors.js";
import type { CliFlags } from "../../request.js";
import {
  applyCommandPinning,
  ORCHESTRATION_SENDER_LABEL,
  type PinningInput,
} from "./command-pinning.js";

const CONTEXT: CallContext = {
  target: parseTargetName("harness"),
  operation: { surface: "cli", name: "worktree create" },
};

/** The `--from` the backend adds to every `orchestration send`. */
const SENDER = `--from=${ORCHESTRATION_SENDER_LABEL}`;

/** A pinning input for one command path. */
function input(
  command: string,
  flags: CliFlags = {},
  targetKind: "local" | "paired" = "paired",
): PinningInput {
  const words = command.split(" ");
  return {
    candidates: words.map((_, index) => words.slice(0, index + 1).join(" ")),
    words,
    flags,
    targetKind,
  };
}

/** The error code pinning throws, or the tokens it adds. */
function outcome(pinning: PinningInput): string | string[] {
  try {
    return applyCommandPinning(pinning, CONTEXT);
  } catch (error) {
    return isOrcaBackendError(error) ? `${error.code}` : "unexpected";
  }
}

describe("applyCommandPinning", () => {
  it("leaves an ordinary command alone", () => {
    expect(outcome(input("worktree list", { limit: "5" }))).toEqual([]);
  });

  it.each(["mcp stdio-bridge", "agent-teams-tmux", "claude-teams"])(
    "refuses %s, which bypasses Orca's parser",
    (command) => {
      expect(outcome(input(command))).toBe("not_supported");
    },
  );

  // Orca's pre-parser branches read only the first words (`src/cli/cli-main.ts:66,71`,
  // `src/cli/index.ts:15`), so words after them in an operation's name still reach the branch.
  it.each(["mcp stdio-bridge extra", "agent-teams-tmux extra words", "claude-teams extra"])(
    "refuses %s, a pre-parser entry with words after it in the name",
    (command) => {
      expect(outcome(input(command))).toBe("not_supported");
    },
  );

  it.each([["cdp-url"], ["CDP-URL"], ["cdp_url"], [["url", "cdp-url"]]])(
    "refuses get --what %o, which returns the address that controls the browser",
    (what) => {
      expect(outcome(input("get", { what }, "local"))).toBe("not_supported");
      expect(outcome(input("get", { what }, "paired"))).toBe("not_supported");
    },
  );

  it.each([["get cdp-url"], ["GET  CDP_URL"], ["get 'cdp-url'"], [["get title", "get cdp-url"]]])(
    "refuses exec --command %o, which asks agent-browser for the same address",
    (command) => {
      expect(outcome(input("exec", { command }, "local"))).toBe("not_supported");
      expect(outcome(input("exec", { command }, "paired"))).toBe("not_supported");
    },
  );

  it("keeps exec for every other agent-browser command", () => {
    expect(outcome(input("exec", { command: "get title" }))).toEqual([]);
    expect(outcome(input("exec", { command: "snapshot -i" }))).toEqual([]);
    expect(outcome(input("exec"))).toEqual([]);
  });

  it("keeps get for every other property, and a bare --what", () => {
    expect(outcome(input("get", { what: "url" }))).toEqual([]);
    expect(outcome(input("get", { what: "title", element: "@e1" }))).toEqual([]);
    expect(outcome(input("get", { what: true }))).toEqual([]);
    expect(outcome(input("get"))).toEqual([]);
  });

  it("refuses --since on worktree ps, which lists other targets too", () => {
    expect(outcome(input("worktree ps", { since: "1h" }))).toBe("invalid_arguments");
    expect(outcome(input("worktree ps", { limit: "5" }))).toEqual([]);
  });

  it.each(["active", "current", " Active "])(
    "refuses --parent-worktree %j on worktree create and set",
    (parent) => {
      expect(outcome(input("worktree create", { "parent-worktree": parent }))).toBe(
        "invalid_arguments",
      );
      expect(outcome(input("worktree set", { "parent-worktree": parent }))).toBe(
        "invalid_arguments",
      );
    },
  );

  it.each<[string, CliFlags]>([
    [
      "a list whose last item is caller-relative",
      { "parent-worktree": ["worktree:abc", "active"] },
    ],
    ["an empty value", { "parent-worktree": "" }],
    ["a blank value", { "parent-worktree": "  " }],
    ["no value", { "parent-worktree": true }],
  ])("refuses %s for --parent-worktree", (_label, flags) => {
    expect(outcome(input("worktree create", flags))).toBe("invalid_arguments");
    expect(outcome(input("worktree set", flags))).toBe("invalid_arguments");
  });

  it.each<[string, CliFlags]>([
    ["an empty --parent-worktree list", { "parent-worktree": [] }],
    ["an empty --no-parent list", { "no-parent": [] }],
    ["a --no-parent with a value", { "no-parent": "false" }],
  ])("still adds --no-parent for %s, which renders no usable parent", (_label, flags) => {
    expect(outcome(input("worktree create", flags))).toEqual(["--no-parent"]);
  });

  it("adds --no-parent to worktree create when no parent is named", () => {
    expect(outcome(input("worktree create", { name: "x" }))).toEqual(["--no-parent"]);
    expect(outcome(input("worktree create", { name: "x" }, "local"))).toEqual(["--no-parent"]);
  });

  it("keeps a named parent or an explicit --no-parent as given", () => {
    const named = input("worktree create", { "parent-worktree": "worktree:abc" });
    const noParent = input("worktree create", { "no-parent": true });

    expect(outcome(named)).toEqual([]);
    expect(outcome(noParent)).toEqual([]);
  });

  it("does not add --no-parent to worktree set", () => {
    expect(outcome(input("worktree set", { worktree: "id:x" }))).toEqual([]);
  });

  it("adds --full to every orchestration command", () => {
    expect(outcome(input("orchestration send", { to: "x" }))).toEqual([SENDER, "--full"]);
    expect(outcome(input("orchestration inbox"))).toEqual(["--full"]);
  });

  it.each(["local", "paired"] as const)(
    "sends orchestration mail on a %s target as the server, never as the caller's --from",
    (targetKind) => {
      const own = outcome(input("orchestration send", { to: "x" }, targetKind));
      const named = outcome(input("orchestration send", { to: "x", from: "term_x" }, targetKind));

      expect(own).toEqual([SENDER, "--full"]);
      expect(named).toBe("invalid_arguments");
    },
  );

  it("keeps --from on the commands that take a caller identity and are write or stricter", () => {
    expect(outcome(input("orchestration reply", { id: "m", from: "term_x" }))).toEqual(["--full"]);
  });

  it.each(["file", "body-file", "text-file", "values-file"])(
    "refuses the file flag --%s for a paired target",
    (name) => {
      const flags: CliFlags = { [name]: "/path/to/file" };

      expect(outcome(input("orchestration send", flags, "paired"))).toBe("invalid_arguments");
    },
  );

  it("allows file flags for the local target, where this machine is the target", () => {
    const flags: CliFlags = { "body-file": "/path/to/file" };

    expect(outcome(input("orchestration send", flags, "local"))).toEqual([SENDER, "--full"]);
  });

  it("does not mistake a flag that merely contains 'file' for a file flag", () => {
    expect(outcome(input("worktree list", { profile: "x", "files-modified": true }))).toEqual([]);
  });
  it.each([
    ["drive read", { out: "/path/to/data/doc.pdf" }],
    ["gmail read", { download: "a.pdf" }],
    ["gmail draft", { attach: "a.pdf" }],
    ["plugin dev watch", { shot: "/path/to/data/shot.png" }],
  ])(
    "refuses %s with a local-path flag on a paired target, and allows it on local",
    (command, flags) => {
      expect(outcome(input(command, flags, "paired"))).toBe("invalid_arguments");
      expect(outcome(input(command, flags, "local"))).toEqual([]);
    },
  );

  it("refuses a positional that fills a local-path flag on a paired target", () => {
    const words = ["drive", "upload", "report.pdf"];
    const byPosition: PinningInput = {
      candidates: ["drive", "drive upload"],
      words,
      flags: {},
      targetKind: "paired",
    };

    expect(outcome(byPosition)).toBe("invalid_arguments");
    expect(outcome({ ...byPosition, targetKind: "local" })).toEqual([]);
  });

  it("refuses a local-path positional reached through command words in the positionals", () => {
    const viaPositionals: PinningInput = {
      candidates: ["drive", "drive upload"],
      words: ["drive", "upload", "report.pdf"],
      flags: {},
      targetKind: "paired",
    };

    expect(outcome({ ...viaPositionals, candidates: ["drive"] })).toEqual([]);
    expect(outcome(viaPositionals)).toBe("invalid_arguments");
  });

  it("allows a command's other positionals and flags on a paired target", () => {
    const read: PinningInput = {
      candidates: ["drive", "drive read"],
      words: ["drive", "read", "doc-ref"],
      flags: { offset: "2" },
      targetKind: "paired",
    };

    expect(outcome(read)).toEqual([]);
  });
});
