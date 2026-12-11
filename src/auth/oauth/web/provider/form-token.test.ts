import { describe, expect, it } from "vitest";
import { InteractionFormGuard } from "./form-token.js";

const ORIGIN = "https://orca.example.com";
const guard = new InteractionFormGuard("fake-cookie-key-for-tests", ORIGIN);

describe("InteractionFormGuard tokens", () => {
  it("accepts the token for the same sign-in only", () => {
    const token = guard.tokenFor("interaction-1");

    expect(guard.isGenuine("interaction-1", token)).toBe(true);
    expect(guard.isGenuine("interaction-2", token)).toBe(false);
  });

  it.each([
    ["no token", null],
    ["an empty token", ""],
    ["a shorter token", "abc"],
  ])("refuses %s", (_label, presented) => {
    expect(guard.isGenuine("interaction-1", presented)).toBe(false);
  });

  it("depends on the key", () => {
    const other = new InteractionFormGuard("another-fake-cookie-key", ORIGIN);

    expect(other.tokenFor("interaction-1")).not.toBe(guard.tokenFor("interaction-1"));
  });
});

describe("InteractionFormGuard origins", () => {
  it.each([
    ["no statement", {}, true],
    ["same-origin fetch metadata", { "sec-fetch-site": "same-origin" }, true],
    ["the public origin", { origin: ORIGIN }, true],
    ["an opaque origin, which no-referrer pages send", { origin: "null" }, true],
    ["a cross-site fetch", { "sec-fetch-site": "cross-site" }, false],
    ["a same-site fetch from another origin", { "sec-fetch-site": "same-site" }, false],
    ["a fetch the user typed", { "sec-fetch-site": "none" }, false],
    ["another origin", { origin: "https://attacker.example" }, false],
    ["the public origin on another port", { origin: `${ORIGIN}:8443` }, false],
  ])("judges %s", (_label, headers, expected) => {
    expect(guard.isSameOrigin(headers)).toBe(expected);
  });
});
