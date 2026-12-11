import { describe, expect, it } from "vitest";
import {
  type ExecutionHost,
  formatExecutionHostFlag,
  isSshTargetId,
  MAX_SSH_TARGET_ID_LENGTH,
} from "./execution-host.js";

/** Id shapes Orca generates for added and imported SSH targets at the pinned commit (fake values). */
const ORCA_GENERATED_IDS = ["ssh-1700000000000-abc123", "ssh-1700000000001-zz09xy"];

/** Ids of SSH targets Orca owns as plumbing: an on-demand VM's and a machine provider's. */
const OWNED_IDS = [
  "runtime-ssh-orca-00000000-0000-4000-8000-000000000000",
  "runtime-ssh-00000000-0000-4000-8000-000000000000",
  "machine-example",
  "Runtime-SSH-upper-case",
  "MACHINE-upper-case",
];

/** Values Orca could read as another host form, or that are not ids at all. */
const REFUSED_IDS = [
  "",
  "runtime:other-server",
  "ssh:nested",
  "local host",
  " padded",
  "padded ",
  '"quoted"',
  "'quoted'",
  "-flag",
  ".hidden",
  "a|b",
  "a%3Ab",
  "a/b",
  "tab\there",
  "line\nbreak",
  "é-accented",
];

describe("isSshTargetId", () => {
  it.each(ORCA_GENERATED_IDS)("accepts the Orca-generated id %s", (id) => {
    expect(isSshTargetId(id)).toBe(true);
  });

  it.each(REFUSED_IDS)("refuses %j", (id) => {
    expect(isSshTargetId(id)).toBe(false);
  });

  it.each(OWNED_IDS)("refuses %s, a target Orca owns", (id) => {
    expect(isSshTargetId(id)).toBe(false);
  });

  it("accepts ids that only contain an owned prefix later on", () => {
    expect(isSshTargetId("ssh-runtime-ssh-1")).toBe(true);
    expect(isSshTargetId("my-machine-1")).toBe(true);
  });

  it("accepts an id at the length limit and refuses one past it", () => {
    expect(isSshTargetId("a".repeat(MAX_SSH_TARGET_ID_LENGTH))).toBe(true);
    expect(isSshTargetId("a".repeat(MAX_SSH_TARGET_ID_LENGTH + 1))).toBe(false);
  });

  it.each(ORCA_GENERATED_IDS)("accepts only ids Orca reads back unchanged: %s", (id) => {
    expect(encodeURIComponent(id)).toBe(id);
  });
});

describe("formatExecutionHostFlag", () => {
  it("renders the runtime's own machine as local", () => {
    expect(formatExecutionHostFlag({ kind: "local" })).toBe("local");
  });

  it("renders an SSH target as ssh:<id>", () => {
    const host: ExecutionHost = { kind: "ssh", id: "ssh-1700000000000-abc123" };

    expect(formatExecutionHostFlag(host)).toBe("ssh:ssh-1700000000000-abc123");
  });

  it.each(REFUSED_IDS)("refuses the SSH id %j", (id) => {
    expect(() => formatExecutionHostFlag({ kind: "ssh", id })).toThrow(
      /^Invalid SSH target id: use/,
    );
  });

  it.each(OWNED_IDS)("refuses the owned target %s and says why", (id) => {
    expect(() => formatExecutionHostFlag({ kind: "ssh", id })).toThrow(/not a target Orca owns/);
  });

  it("names the rule, never the refused value", () => {
    const render = () => formatExecutionHostFlag({ kind: "ssh", id: "runtime:other-server" });

    expect(render).toThrow(Error);
    expect(render).not.toThrow(/other-server/);
  });

  it("refuses a runtime host that reached it through a cast", () => {
    const smuggled = { kind: "runtime", id: "other-server" } as unknown as ExecutionHost;

    expect(() => formatExecutionHostFlag(smuggled)).toThrow(/kind must be "local" or "ssh"/);
  });
});
