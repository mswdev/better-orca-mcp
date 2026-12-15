import { describe, expect, it } from "vitest";
import { checkRequest } from "../../backend/native/backend/request-checks.js";
import { isStreamingMethod } from "../../backend/native/streaming-methods.js";
import type { BackendRequest } from "../../backend/request.js";
import { parseTargetName } from "../../fleet/target.js";
import { RPC_REFUSED_METHODS } from "../_shared/rpc-backend-handling.js";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import {
  describeMethod,
  describeUnclassifiedRefusals,
  parameterNotesOf,
} from "./method-description.js";
import { CHECKED_IN_SOURCES } from "./operation-description.js";

describe("describeMethod", () => {
  it("describes a runtime method with its class, entry and parameter reach", () => {
    const description = describeMethod("git.diff");

    expect(description).toMatchObject({
      address: "rpc:git.diff",
      requested: "rpc:git.diff",
      operationClass: "read",
      argumentRule: undefined,
      command: undefined,
      preParserEntryPoint: undefined,
      backend: { alwaysRefused: false, refusedOnPairedTargets: false, addedFlags: [] },
      localPathFlags: [],
    });
    expect(description?.method?.params.kind).toBe("schema");
    const filePath = description?.parameterReach.find((row) => row.parameter === "filePath");
    expect(filePath).toMatchObject({ kind: "path", scope: "worktree-links-followed" });
  });

  it("marks a runtime method a curated tool calls as curated", () => {
    const sources = {
      ...CHECKED_IN_SOURCES,
      curated: [{ surface: "rpc" as const, name: "git.diff" }],
    };

    expect(describeMethod("git.diff", sources)?.curated).toBe(true);
    expect(describeMethod("git.diff")?.curated).toBe(false);
  });

  it("reports a method the table does not classify as unclassified", () => {
    const sources = { ...CHECKED_IN_SOURCES, table: [] };

    const description = describeMethod("git.diff", sources);

    expect(description?.method?.name).toBe("git.diff");
    expect(description?.operationClass).toBeUndefined();
  });

  it("knows no unknown runtime method", () => {
    expect(describeMethod("no.such.method")).toBeUndefined();
  });
});

describe("a runtime method's handling", () => {
  it("names the parameters refused on every method, matching the native backend's second line", () => {
    const request = (hostId: string): BackendRequest => ({
      target: { kind: "local", name: parseTargetName("local") },
      operation: { surface: "rpc", name: "git.diff" },
      args: { kind: "rpc", params: { hostId } },
    });

    expect(describeMethod("git.diff")?.backend.refusedArguments.join(" ")).toMatch(
      /`runtime:<id>` value under any key named like a host/,
    );
    expect(() => checkRequest(request("runtime:env-1"))).toThrow(/another Orca runtime/);
    expect(() => checkRequest(request("ssh:build-box"))).not.toThrow();
  });

  it("refuses a streaming method outright, saying it streams", () => {
    const stream = describeMethod("terminal.subscribe");

    expect(stream?.method?.streaming).toBe(true);
    expect(stream?.backend.alwaysRefused).toBe(true);
    expect(stream?.backend.refusedArguments[0]).toMatch(/streams/);
  });

  it("refuses a method that ends a subscription outright, saying the server manages its own", () => {
    const handling = describeMethod("files.unwatch")?.backend;

    expect(handling?.alwaysRefused).toBe(true);
    expect(handling?.refusedArguments[0]).toMatch(/manages its own subscriptions/);
  });

  it.each(Object.keys(RPC_REFUSED_METHODS))("refuses %s outright, with the reason", (name) => {
    const handling = describeMethod(name)?.backend;

    expect(handling?.alwaysRefused).toBe(true);
    expect(handling?.refusedArguments[0]).toBe(`every call: ${RPC_REFUSED_METHODS[name]}`);
  });

  it("says what is refused while a method has no class", () => {
    const unclassifiedSources = { ...CHECKED_IN_SOURCES, table: [] };

    const pending = describeMethod("git.diff", unclassifiedSources)?.backend.refusedArguments.join(
      " ",
    );
    const classified = describeMethod("git.diff")?.backend.refusedArguments.join(" ");

    expect(pending).toMatch(/while the method has no class: a parameter at any depth named/);
    expect(classified).not.toMatch(/has no class/);
  });

  it("names each parameter listed for a method with no class after the pattern refusal", () => {
    const notes = describeUnclassifiedRefusals(["paneKey"]);

    expect(notes[0]).toMatch(/while the method has no class: a parameter at any depth named/);
    expect(notes[1]).toMatch(/^`paneKey` at any depth, while the method has no class/);
  });

  it("says a connector method's bot chat is refused whatever its class", () => {
    const handling = describeMethod("connector.act")?.backend.refusedArguments.join(" ");

    expect(handling).toMatch(/`sessionId` refused: it names the bot chat the call acts as/);
  });

  it("names the refused and server-set parameters of one method", () => {
    const handling = describeMethod("orchestration.send")?.backend;

    expect(handling?.refusedArguments).toContain("`from` refused: set by this server");
    expect(handling?.refusedArguments.join(" ")).toMatch(/`on` refused: it names a paired server/);
    expect(handling?.addedFlags).toEqual([
      '`from` = "better-orca-mcp": the server sends mail as itself, never as a terminal it names',
    ]);
  });
});

describe("parameterNotesOf", () => {
  it("says what each parameter reaches and what the server does with it", () => {
    const notes = new Map(
      parameterNotesOf("worktree.create").map((row) => [row.parameter, row.notes]),
    );

    expect(notes.get("noParent")).toEqual(["set by this server"]);
    expect(notes.get("parentWorktree")).toContainEqual(
      expect.stringMatching(/^refused when it is empty, `active`, `current`/),
    );
    expect(notes.get("cwdParentWorktree")).toContainEqual(
      expect.stringMatching(/^refused: Orca's CLI fills it/),
    );
  });

  it.each([
    ["git.diff", "filePath", /^a path on the target, read: relative to the worktree/],
    [
      "browser.setCredentials",
      "pass",
      /^a secret: removed from the answer and errors, never recorded$/,
    ],
    ["browser.exec", "command", /^refused when it holds `cdpurl` anywhere/],
    ["folderWorkspace.create", "connectionId", /^refused when it is `runtime:<id>`/],
    ["ssh.connect", "targetId", /^allowed: it names one of the target's saved SSH hosts/],
  ])("notes %s %s", (method, parameter, pattern) => {
    const row = parameterNotesOf(method).find((entry) => entry.parameter === parameter);

    expect(row?.notes).toContainEqual(expect.stringMatching(pattern));
  });

  it("notes a claimed caller, a switch and another reach in words", () => {
    const kinds = parameterNotesOf("orchestration.reply").flatMap((row) => row.notes);
    const all = getRpcCatalog().methods.flatMap((method) =>
      parameterNotesOf(method.name).flatMap((row) => row.notes),
    );

    expect(all).toContainEqual(expect.stringMatching(/^refused: it says who the caller is$/));
    expect(all).toContainEqual(expect.stringMatching(/^raises the class to \w+: /));
    expect(all).toContainEqual(expect.stringMatching(/^(selector|command): /));
    expect(kinds.length).toBeGreaterThan(0);
  });

  it("agrees with the native backend on which methods stream", () => {
    const disagreeing = getRpcCatalog()
      .methods.filter((method) => method.streaming !== isStreamingMethod(method.name))
      .map((method) => method.name);

    expect(disagreeing).toEqual([]);
  });
});
