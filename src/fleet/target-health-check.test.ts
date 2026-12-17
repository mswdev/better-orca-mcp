import { describe, expect, it } from "vitest";
import {
  ANSWER_MEMORY_FULL_MESSAGE,
  ANSWER_TOO_LARGE_MESSAGE,
  answerMemoryFullError,
  answerTooLargeError,
  REPLY_TOO_LARGE_CODE,
} from "../backend/_shared/answer-limits.js";
import { describeBackendFailure } from "../backend/failure-description.js";
import { parseOperationAddress } from "../catalog/operation.js";
import { loadCliFixture } from "../test-support/cli-fakes.js";
import { parseTargetName } from "./target.js";
import {
  DROPPED_ANSWER_ORCA_CODE,
  healthFromFailure,
  healthFromStatus,
  isHealthy,
  versionSkewFields,
} from "./target-health-check.js";

const TARGET = parseTargetName("harness");
const PINNED = "1.4.302";

/** The `result` of a recorded status run. */
function recordedStatus(name: string): unknown {
  return (JSON.parse(loadCliFixture(name).stdout) as { result: unknown }).result;
}

describe("healthFromStatus", () => {
  it("reports a paired target that answered status as healthy", () => {
    const health = healthFromStatus(TARGET, recordedStatus("status-paired"), PINNED);

    expect(health).toEqual({
      target: "harness",
      reachable: true,
      authenticated: true,
      protocolCompatible: true,
      orcaVersion: "1.4.302",
      comparedWithPinnedRelease: "same",
      // The recorded status keeps only three of the runtime's capabilities, none of these two.
      missingCapabilities: ["question_answers", "item_detail"],
    });
    expect(isHealthy(health)).toBe(true);
  });

  it("reports an offline local runtime as unreachable", () => {
    const health = healthFromStatus(TARGET, recordedStatus("status-local-offline"), PINNED);

    expect(health).toMatchObject({ reachable: false, authenticated: false });
    expect(health.error?.code).toBe("target_unreachable");
    expect(isHealthy(health)).toBe(false);
  });

  it.each([
    ["1.5.0", "newer"],
    ["1.4.301", "older"],
  ] as const)(
    "reports a runtime at %s as %s, with its note, without calling it unhealthy",
    (appVersion, comparison) => {
      const status = { runtime: { reachable: true, appVersion } };

      const health = healthFromStatus(TARGET, status, PINNED);

      expect(health.comparedWithPinnedRelease).toBe(comparison);
      expect(health.pinnedReleaseNote).toContain(`${comparison} Orca than the release`);
      expect(isHealthy(health)).toBe(true);
    },
  );

  it("gives no note for the pinned release", () => {
    const status = { runtime: { reachable: true, appVersion: PINNED } };

    expect(healthFromStatus(TARGET, status, PINNED)).not.toHaveProperty("pinnedReleaseNote");
  });

  it("reports the release as unknown when the runtime reports no version", () => {
    const health = healthFromStatus(TARGET, { runtime: { reachable: true } }, PINNED);

    expect(health).not.toHaveProperty("orcaVersion");
    expect(health.comparedWithPinnedRelease).toBe("unknown");
    expect(health.pinnedReleaseNote).toMatch(/whether it is older or newer is not known/);
  });

  it("reports which depended capabilities the runtime lists", () => {
    const capabilities = ["agent-session.item-detail.v1", "other.v1"];

    const health = healthFromStatus(TARGET, { runtime: { reachable: true, capabilities } }, PINNED);

    expect(health.missingCapabilities).toEqual(["question_answers"]);
  });

  it("says capabilities were not reported when the runtime sends no list", () => {
    const health = healthFromStatus(TARGET, { runtime: { reachable: true } }, PINNED);

    expect(health.missingCapabilities).toBe("not_reported");
    expect(isHealthy(health)).toBe(true);
  });

  it.each(["1.4.302\u001b[2J", "x".repeat(65), "", "-1.0.0", 1.4])(
    "leaves out a reported version %j that does not look like one",
    (appVersion) => {
      const health = healthFromStatus(TARGET, { runtime: { reachable: true, appVersion } }, PINNED);

      expect(health).not.toHaveProperty("orcaVersion");
      expect(isHealthy(health)).toBe(true);
    },
  );

  it("keeps prerelease and build versions", () => {
    const status = { runtime: { reachable: true, appVersion: "1.5.0-rc.1+build.7" } };

    expect(healthFromStatus(TARGET, status, PINNED).orcaVersion).toBe("1.5.0-rc.1+build.7");
  });

  it.each(["dev", "1.5.0-rc.1+build.7"])(
    "reports a version %s it cannot compare as unknown, never as the same",
    (appVersion) => {
      const health = healthFromStatus(TARGET, { runtime: { reachable: true, appVersion } }, PINNED);

      expect(health.orcaVersion).toBe(appVersion);
      expect(health.comparedWithPinnedRelease).toBe("unknown");
    },
  );

  it.each([
    ["an unreadable status", { runtime: "x" }],
    ["a runtime that is not running", { runtime: { reachable: false, appVersion: PINNED } }],
  ])("compares nothing for %s", (_name, status) => {
    const health = healthFromStatus(TARGET, status, PINNED);

    expect(versionSkewFields(health)).toEqual({});
  });

  it.each([null, "text", [], { runtime: "x" }, { runtime: { reachable: "yes" } }])(
    "reports an unreadable status %j as unhealthy",
    (status) => {
      const health = healthFromStatus(TARGET, status, PINNED);

      expect(health.error?.code).toBe("internal");
      expect(isHealthy(health)).toBe(false);
    },
  );
});

describe("healthFromFailure", () => {
  it.each([
    { code: "target_unreachable", reachable: false, authenticated: false },
    { code: "timeout", reachable: false, authenticated: false },
    { code: "backend_unavailable", reachable: false, authenticated: false },
    { code: "internal", reachable: false, authenticated: false },
    { code: "target_unauthenticated", reachable: true, authenticated: false },
    {
      code: "incompatible_protocol",
      reachable: true,
      authenticated: true,
      protocolCompatible: false,
    },
    { code: "orca_error", reachable: true, authenticated: true },
    { code: "not_supported", reachable: true, authenticated: true },
  ])("reads $code as reachable=$reachable authenticated=$authenticated", (expected) => {
    const failure = { code: expected.code, message: "m" };

    const health = healthFromFailure(TARGET, failure);

    expect(health.reachable).toBe(expected.reachable);
    expect(health.authenticated).toBe(expected.authenticated);
    expect(health.protocolCompatible).toBe(expected.protocolCompatible);
    expect(health.error).toEqual(failure);
    expect(isHealthy(health)).toBe(false);
  });

  it.each([
    [
      "dropped because the server's memory for answers was full",
      answerMemoryFullError,
      ANSWER_MEMORY_FULL_MESSAGE,
    ],
    ["refused for its size", answerTooLargeError, ANSWER_TOO_LARGE_MESSAGE],
  ])(
    "reads an answer %s as reachable and authenticated, with the error as before",
    (_name, makeError, message) => {
      const error = makeError({ target: TARGET, operation: parseOperationAddress("cli:status") });
      const failure = describeBackendFailure(error);

      const health = healthFromFailure(TARGET, failure);

      expect(failure.orcaCode).toBe(REPLY_TOO_LARGE_CODE);
      expect(health).toEqual({
        target: TARGET,
        reachable: true,
        authenticated: true,
        error: { code: "internal", message },
      });
      expect(isHealthy(health)).toBe(false);
    },
  );

  it.each([
    ["internal with another Orca code", { code: "internal", orcaCode: "runtime_error" }],
    [
      "Orca's too-large code under another code",
      { code: "timeout", orcaCode: REPLY_TOO_LARGE_CODE },
    ],
  ])("reads %s as unreachable, as before", (_name, fields) => {
    const health = healthFromFailure(TARGET, { ...fields, message: "m" });

    expect({ reachable: health.reachable, authenticated: health.authenticated }).toEqual({
      reachable: false,
      authenticated: false,
    });
    expect(health.error).toEqual({ code: fields.code, message: "m" });
  });

  it("knows Orca's too-large code as the backend gives it", () => {
    expect(DROPPED_ANSWER_ORCA_CODE).toBe(REPLY_TOO_LARGE_CODE);
  });
});

describe("versionSkewFields", () => {
  it("passes on the comparison, its note and the capabilities", () => {
    const status = { runtime: { reachable: true, appVersion: "1.5.0", capabilities: [] } };

    const fields = versionSkewFields(healthFromStatus(TARGET, status, PINNED));

    expect(fields).toEqual({
      comparedWithPinnedRelease: "newer",
      pinnedReleaseNote: expect.stringMatching(/^This target runs a newer Orca/),
      missingCapabilities: ["question_answers", "item_detail"],
    });
  });

  it("passes on nothing for a failed check", () => {
    const health = healthFromFailure(TARGET, { code: "timeout", message: "late" });

    expect(versionSkewFields(health)).toEqual({});
  });
});
