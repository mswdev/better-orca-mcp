import { describe, expect, it } from "vitest";
import { toAgentKind, toAgentState, toBlockedOn, toTurnOutcome } from "./agent-state.js";

describe("toAgentKind", () => {
  it.each([
    ["chat", "chat"],
    ["terminal", "terminal"],
    ["browser", "unknown"],
    ["", "unknown"],
  ])("reads %j as %s", (orcaKind, kind) => {
    expect(toAgentKind(orcaKind)).toBe(kind);
  });
});

describe("toAgentState", () => {
  it.each([
    ["working", "working"],
    ["blocked", "waiting_for_user"],
    ["waiting", "waiting_for_user"],
    ["done", "done"],
    ["sleeping", "unknown"],
    ["toString", "unknown"],
    ["", "unknown"],
  ])("reads Orca's %j as %s", (orcaState, state) => {
    expect(toAgentState(orcaState)).toBe(state);
  });
});

describe("toBlockedOn", () => {
  it.each([
    ["waiting", "question"],
    ["blocked", "permission"],
  ] as const)("reads a chat in Orca's %s state as waiting for a %s", (orcaState, blockedOn) => {
    expect(toBlockedOn({ kind: "chat", orcaState })).toBe(blockedOn);
  });

  it.each([
    ["permission", "permission"],
    ["question", "question"],
    ["auth", "sign_in"],
  ] as const)(
    "reads a terminal agent blocked on %s from its terminal status",
    (kind, blockedOn) => {
      const programStatus = { state: "blocked", kind };

      expect(toBlockedOn({ kind: "terminal", orcaState: "waiting", programStatus })).toBe(
        blockedOn,
      );
    },
  );

  it.each([
    ["no terminal status", undefined],
    ["a terminal status that is not blocked", { state: "idle" }],
    ["a blocked status without a kind", { state: "blocked" }],
    ["a kind this server does not know", { state: "blocked", kind: "payment" }],
  ])("does not say what a waiting terminal agent waits for with %s", (_label, programStatus) => {
    const evidence = {
      kind: "terminal" as const,
      orcaState: "waiting",
      ...(programStatus === undefined ? {} : { programStatus }),
    };

    expect(toBlockedOn(evidence)).toBeUndefined();
  });

  it("says nothing for an agent that is not waiting, whatever its terminal status", () => {
    const programStatus = { state: "blocked", kind: "permission" };

    expect(toBlockedOn({ kind: "terminal", orcaState: "working", programStatus })).toBeUndefined();
    expect(toBlockedOn({ kind: "chat", orcaState: "done" })).toBeUndefined();
  });

  it("says nothing for an agent of an unknown kind", () => {
    const programStatus = { state: "blocked", kind: "permission" };

    expect(toBlockedOn({ kind: "unknown", orcaState: "blocked", programStatus })).toBeUndefined();
  });
});

describe("toTurnOutcome", () => {
  it.each(["success", "failure", "cancellation"])("reads a done agent's %s", (outcome) => {
    expect(toTurnOutcome("done", outcome)).toBe(outcome);
  });

  it("says nothing for an outcome it does not know, a missing one, or an agent not done", () => {
    expect(toTurnOutcome("done", "exploded")).toBeUndefined();
    expect(toTurnOutcome("done", undefined)).toBeUndefined();
    expect(toTurnOutcome("working", "failure")).toBeUndefined();
  });
});
