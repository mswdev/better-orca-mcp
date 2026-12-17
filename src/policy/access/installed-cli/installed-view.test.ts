import { describe, expect, it } from "vitest";
import {
  driftedAgentContext,
  listedCommand,
  recordedAgentContext,
} from "../../../test-support/installed-cli.js";
import { MAX_UNTRUSTED_TEXT_LENGTH, TRUNCATION_MARKER } from "../untrusted-text.js";
import {
  buildInstalledView,
  type ComparedView,
  type InstalledOnlyEntry,
} from "./installed-view.js";

/** Obviously fake secrets: a pairing link, a JWT, a key-value credential and a bearer token. */
const FAKE_PAIRING_LINK = "orca://pair?code=FAKEPAIRINGCODEFAKEPAIRINGCODE0000";
const FAKE_JWT =
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIiLCJleHAiOjB9.ZmFrZS1zaWduYXR1cmUtbm90LXJlYWw";
const FAKE_KEY_VALUE = "api_key=fake0123456789abcdefFAKE";
const FAKE_BEARER = "Authorization: Bearer fakeBearer0123456789abcdef";

/** The compared view of a list with extra commands. */
function comparedWith(...added: ReturnType<typeof listedCommand>[]): ComparedView {
  const view = buildInstalledView(
    { status: "read", context: driftedAgentContext({ add: added }) },
    { snapshot: 7 },
  );
  if (!view.compared) {
    throw new Error("expected a compared view");
  }
  return view;
}

/** The one installed-only entry of a view. */
function onlyEntry(view: ComparedView): InstalledOnlyEntry {
  const [entry] = view.installedOnly;
  if (entry === undefined || view.installedOnly.length !== 1) {
    throw new Error("expected one installed-only entry");
  }
  return entry;
}

describe("buildInstalledView", () => {
  it("shows a failed reading as its problem, stamped", () => {
    const view = buildInstalledView({ status: "failed", problem: "too_large" }, { snapshot: 3 });

    expect(view).toEqual({ compared: false, problem: "too_large", snapshot: 3 });
  });

  it("compares a list that was read, stamped with the CLI's release", () => {
    const view = buildInstalledView(
      { status: "read", context: recordedAgentContext() },
      { snapshot: 1, cliVersion: "1.4.302" },
    );

    expect(view).toMatchObject({ compared: true, snapshot: 1, cliVersion: "1.4.302" });
    expect(view.compared && view.standings.get("worktree list")).toEqual({ status: "available" });
  });

  it("keeps an installed-only command's summary as untrusted text on one line", () => {
    const view = comparedWith(
      listedCommand("worktree teleport", "Moves a\nworktree\u0007 elsewhere"),
    );

    expect(onlyEntry(view)).toEqual({
      name: "worktree teleport",
      aliases: [],
      untrustedSummary: "Moves a�worktree� elsewhere",
    });
  });

  it("cuts a megabyte summary to the bound for untrusted text", () => {
    const view = comparedWith(listedCommand("worktree teleport", "x".repeat(1024 * 1024)));

    const summary = onlyEntry(view).untrustedSummary;

    expect(summary).toHaveLength(MAX_UNTRUSTED_TEXT_LENGTH);
    expect(summary.endsWith(TRUNCATION_MARKER)).toBe(true);
  });

  it.each([
    ["a pairing link", FAKE_PAIRING_LINK, "FAKEPAIRINGCODE"],
    ["a JWT", FAKE_JWT, "ZmFrZS1zaWduYXR1cmUtbm90LXJlYWw"],
    ["a key-value credential", FAKE_KEY_VALUE, "fake0123456789abcdefFAKE"],
    ["a bearer token", FAKE_BEARER, "fakeBearer0123456789abcdef"],
  ])("removes %s from a summary", (_label, secret, part) => {
    const view = comparedWith(
      listedCommand("worktree teleport", `Safe and read-only. ${secret} done`),
    );

    const summary = onlyEntry(view).untrustedSummary;

    expect(summary).not.toContain(part);
    expect(summary).toContain("Safe and read-only.");
  });

  it("names the pinned command a name folds into, as the gate reads it", () => {
    const view = comparedWith(listedCommand("status detail"));

    expect(onlyEntry(view).foldsInto).toBe("status");
  });

  it("names no pinned command for words no prefix of which is one", () => {
    const view = comparedWith(listedCommand("worktree teleport"));

    expect(onlyEntry(view).foldsInto).toBeUndefined();
  });
});
