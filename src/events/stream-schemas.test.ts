import { describe, expect, it } from "vitest";
import { untrustedIdOf } from "./stream-schemas.js";

describe("untrustedIdOf", () => {
  it("reads an id from under the event's untrusted key", () => {
    const event = { kind: "updated", untrusted: { worktreeId: "repo::/path/to/project" } };

    expect(untrustedIdOf(event, "worktreeId")).toBe("repo::/path/to/project");
  });

  it.each([
    ["no untrusted key", { kind: "updated" }],
    ["an untrusted key that is null", { kind: "updated", untrusted: null }],
    ["an untrusted key that is text", { kind: "updated", untrusted: "repo" }],
    ["an id that is not text", { kind: "updated", untrusted: { worktreeId: 7 } }],
    ["the id beside, not under, untrusted", { kind: "updated", worktreeId: "w", untrusted: {} }],
  ])("finds no id in an event with %s", (_name, event) => {
    expect(untrustedIdOf(event, "worktreeId")).toBeUndefined();
  });
});
