import { describe, expect, it } from "vitest";
import type { CliArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import type { ConfirmationOutcome, ConfirmationPrompt } from "../confirmation.js";
import type { PolicyDecision } from "../gate.js";
import type { Tier, TransportMode } from "../tier.js";
import { type AuthorizeRequest, authorize } from "./authorize.js";
import { createPolicyConfig } from "./policy-config.js";

/*
 * `authorize` asked directly about a `cli:` name that folds a positional into a command
 * (`cli:search flaky`). The gate refuses such a name before it asks; asked anyway, as a pre-check
 * or after a later change, `authorize` decides it as its canonical form: the command, with the
 * folded words before the call's own positionals.
 */

/** One question to `authorize`, described by what varies. */
interface Question {
  readonly operation: string;
  /** The call's own positionals; the arguments are not known when left out. */
  readonly positionals?: readonly string[];
  readonly flags?: CliArgs["flags"];
  readonly tier?: Tier;
  readonly mode?: TransportMode;
  readonly deny?: string[];
  readonly classLimit?: "read";
}

/** The decision, and every prompt the confirm function was shown. */
interface Answer {
  readonly decision: PolicyDecision;
  readonly prompts: readonly ConfirmationPrompt[];
}

/** Asks `authorize` one question, with a confirm function that confirms. */
async function ask(question: Question): Promise<Answer> {
  const prompts: ConfirmationPrompt[] = [];
  const mode = question.mode ?? "stdio";
  const args: CliArgs | undefined =
    question.positionals === undefined
      ? undefined
      : { kind: "cli", positionals: question.positionals, flags: question.flags ?? {} };
  const request: AuthorizeRequest = {
    auth: {
      scheme: mode === "stdio" ? "stdio" : "bearer",
      clientId: "c-1",
      tier: question.tier ?? "full",
    },
    mode,
    tool: "orca_run_write",
    origin: "tool",
    target: createLocalTarget(),
    operation: parseOperationAddress(question.operation),
    confirm: async (prompt): Promise<ConfirmationOutcome> => {
      prompts.push(prompt);
      return "confirmed";
    },
    ...(args === undefined ? {} : { args }),
    ...(question.classLimit === undefined ? {} : { classLimit: question.classLimit }),
  };
  const config = createPolicyConfig({
    ORCA_MCP_TIER: "full",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: question.deny,
  });
  const decision = await authorize(request, { lookup: getClassificationLookup(), config });
  return { decision, prompts };
}

/** What a decision comes to: allowed or the reason, and the class applied. */
function verdictOf(answer: Answer): readonly [string, string | undefined] {
  const { decision } = answer;
  return [decision.allowed ? "allowed" : decision.reason, decision.operationClass];
}

/** The folded spelling's verdict and its canonical form's, for the same setting. */
async function bothVerdicts(
  folded: Question,
  canonical: Question,
): Promise<readonly (readonly [string, string | undefined])[]> {
  return [verdictOf(await ask(folded)), verdictOf(await ask(canonical))];
}

describe("authorize: a name that folds a positional into a command", () => {
  it("is denied by an exact deny pattern on its command, with or without its arguments", async () => {
    const deny = ["cli:search"];

    const withArgs = await ask({ operation: "cli:search flaky", positionals: [], deny });
    const withoutArgs = await ask({ operation: "cli:search flaky", deny });

    // `search` is a read only at `--scope conversation`; otherwise its argument rule makes it a write.
    expect(verdictOf(withArgs)).toEqual(["denied_by_pattern", "write"]);
    expect(verdictOf(withoutArgs)).toEqual(["denied_by_pattern", "write"]);
  });

  it("is still denied by a pattern that matches the name as given", async () => {
    const answer = await ask({ operation: "cli:search flaky", deny: ["cli:search *"] });

    expect(verdictOf(answer)).toEqual(["denied_by_pattern", "write"]);
  });

  it("is confirmed as a destructive command at full-confirm, as its canonical form is", async () => {
    const folded = await ask({
      operation: "cli:automations remove auto-1",
      positionals: [],
      tier: "full-confirm",
    });
    const canonical = await ask({
      operation: "cli:automations remove",
      positionals: ["auto-1"],
      tier: "full-confirm",
    });

    expect(folded.decision).toEqual(canonical.decision);
    expect(folded.decision).toMatchObject({ allowed: true, confirmedByHuman: true });
    expect(folded.prompts).toHaveLength(1);
    expect(folded.prompts[0]?.operationClass).toBe("destructive");
  });

  it("is a self command, refused over HTTP and below full, as its canonical form is", async () => {
    const operation = "cli:artifacts delete art-1";
    const canonical = { operation: "cli:artifacts delete", positionals: ["art-1"] };

    const http = await bothVerdicts(
      { operation, positionals: [], mode: "http" },
      { ...canonical, mode: "http" },
    );
    const belowFull = await bothVerdicts(
      { operation, positionals: [], tier: "full-confirm" },
      { ...canonical, tier: "full-confirm" },
    );
    const full = await bothVerdicts({ operation, positionals: [] }, canonical);

    expect(http).toEqual([
      ["self_over_http", "self"],
      ["self_over_http", "self"],
    ]);
    expect(belowFull).toEqual([
      ["tier", "self"],
      ["tier", "self"],
    ]);
    expect(full).toEqual([
      ["allowed", "self"],
      ["allowed", "self"],
    ]);
  });

  it("has its arguments read as the command's: the folded words come first", async () => {
    const verdicts = await bothVerdicts(
      { operation: "cli:search flaky", positionals: ["tests"] },
      { operation: "cli:search", positionals: ["flaky", "tests"] },
    );

    expect(verdicts).toEqual([
      ["arguments_refused", "write"],
      ["arguments_refused", "write"],
    ]);
  });

  it("keeps a read class limit where its command's argument rule keeps it a read", async () => {
    const scope = { scope: "conversation" };

    const verdicts = await bothVerdicts(
      { operation: "cli:search flaky", positionals: [], flags: scope, classLimit: "read" },
      { operation: "cli:search", positionals: ["flaky"], flags: scope, classLimit: "read" },
    );

    expect(verdicts).toEqual([
      ["allowed", "read"],
      ["allowed", "read"],
    ]);
  });

  it("leaves a name with no known prefix unclassified", async () => {
    const answer = await ask({ operation: "cli:not-a-command now", tier: "full-confirm" });

    expect(verdictOf(answer)).toEqual(["unclassified", undefined]);
  });
});
