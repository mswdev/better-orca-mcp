import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import { parseLikeOrca } from "../../test-support/orca-argument-parser.js";
import type { CallContext } from "../_shared/error-shaping.js";
import { isOrcaBackendError } from "../errors.js";
import { TARGET_SELECTION_FLAGS } from "../request.js";
import {
  assertNoNul,
  assertNotBareLink,
  BACKEND_OWNED_FLAGS,
  renderFlag,
  renderFlagTokens,
  renderPositionals,
} from "./argument-rendering.js";

const CONTEXT: CallContext = {
  target: parseTargetName("harness"),
  operation: { surface: "cli", name: "terminal send" },
};

/** The error code a call throws, or `undefined` when it does not throw. */
function codeOf(action: () => unknown): string | undefined {
  try {
    action();
    return undefined;
  } catch (error) {
    return isOrcaBackendError(error) ? error.code : "not-a-backend-error";
  }
}

describe("renderFlag", () => {
  it("renders a valued flag as one token and a bare flag alone", () => {
    expect(renderFlag("text", "hello")).toBe("--text=hello");
    expect(renderFlag("enter", true)).toBe("--enter");
  });
});

describe("renderFlagTokens", () => {
  it("renders values, bare flags and repeatable lists in order", () => {
    const flags = { text: "hi", enter: true as const, reference: ["a", "b"] };

    const tokens = renderFlagTokens(flags, CONTEXT);

    expect(tokens).toEqual(["--text=hi", "--enter", "--reference=a", "--reference=b"]);
  });

  it.each(TARGET_SELECTION_FLAGS)("refuses the selection flag --%s", (name) => {
    const flags: Record<string, string> = { [name]: "anything" };

    expect(codeOf(() => renderFlagTokens(flags, CONTEXT))).toBe("target_selection_rejected");
  });

  it.each(BACKEND_OWNED_FLAGS)("refuses the backend-owned flag --%s", (name) => {
    const flags: Record<string, true> = { [name]: true };

    expect(codeOf(() => renderFlagTokens(flags, CONTEXT))).toBe("invalid_arguments");
  });

  it.each([
    "environment=x",
    "Environment",
    "-environment",
    "--environment",
    "",
    "host name",
    "on\u0000",
  ])("refuses the malformed flag name %j before any other check", (name) => {
    const flags: Record<string, string> = { [name]: "x" };

    expect(codeOf(() => renderFlagTokens(flags, CONTEXT))).toBe("invalid_arguments");
  });

  it("refuses a NUL byte in a value or a list item", () => {
    expect(codeOf(() => renderFlagTokens({ text: "a\u0000b" }, CONTEXT))).toBe("invalid_arguments");
    expect(codeOf(() => renderFlagTokens({ file: ["ok", "a\u0000"] }, CONTEXT))).toBe(
      "invalid_arguments",
    );
  });

  it("never quotes a refused value in its message", () => {
    try {
      renderFlagTokens({ text: "fake-secret\u0000" }, CONTEXT);
    } catch (error) {
      expect(String(error)).not.toContain("fake-secret");
    }
    expect.assertions(1);
  });
});

describe("renderPositionals", () => {
  it("keeps ordinary positionals, including a single dash", () => {
    expect(renderPositionals(["ps", "-", "-x"], CONTEXT)).toEqual(["ps", "-", "-x"]);
  });

  it.each(["--environment=other", "--json", "--"])("refuses the positional %j", (positional) => {
    expect(codeOf(() => renderPositionals([positional], CONTEXT))).toBe("invalid_arguments");
  });

  it("refuses a NUL byte", () => {
    expect(codeOf(() => renderPositionals(["a\u0000"], CONTEXT))).toBe("invalid_arguments");
  });
});

describe("assertNotBareLink", () => {
  it.each(["orca://pair?code=fake", "https://orca.example.com", "HTTP://orca.example.com"])(
    "refuses the lone link %j",
    (link) => {
      expect(codeOf(() => assertNotBareLink([link], CONTEXT))).toBe("invalid_arguments");
    },
  );

  it("accepts a link that is not alone, and a lone command", () => {
    expect(codeOf(() => assertNotBareLink(["open", "https://orca.example.com"], CONTEXT))).toBe(
      undefined,
    );
    expect(codeOf(() => assertNotBareLink(["status"], CONTEXT))).toBe(undefined);
  });
});

describe("assertNoNul", () => {
  it("accepts text without NUL", () => {
    expect(codeOf(() => assertNoNul("plain", CONTEXT))).toBe(undefined);
  });
});

describe("smuggling through Orca's own parsing rule", () => {
  it.each([
    "--environment=never-paired",
    "--environment never-paired",
    "--pairing-code=orca://pair?code=fake",
    "x --host=runtime:other",
    "--json=false",
    "a=b --on=other",
  ])("keeps the value %j as the flag's value", (value) => {
    const argv = [...renderFlagTokens({ text: value, enter: true }, CONTEXT), "--json"];

    const parsed = parseLikeOrca(argv);

    expect(parsed.flags.get("text")).toBe(value);
    expect(parsed.flags.has("environment")).toBe(false);
    expect(parsed.flags.has("pairing-code")).toBe(false);
    expect(parsed.flags.get("json")).toBe(true);
    expect(parsed.commandPath).toEqual([]);
  });

  it("keeps a value that contains '=' and newlines whole", () => {
    const value = "line1\n--environment=x\nkey=value";

    const parsed = parseLikeOrca(renderFlagTokens({ text: value }, CONTEXT));

    expect(parsed.flags.get("text")).toBe(value);
  });

  it("keeps a bare flag from taking a positional when positionals come first", () => {
    const argv = [
      ...renderPositionals(["target-text"], CONTEXT),
      ...renderFlagTokens({ enter: true }, CONTEXT),
    ];

    const parsed = parseLikeOrca(argv);

    expect(parsed.commandPath).toEqual(["target-text"]);
    expect(parsed.flags.get("enter")).toBe(true);
  });
});
