import { describe, expect, it } from "vitest";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES } from "../../backend/errors.js";
import {
  checkOrcaCli,
  describeListingFailure,
  describeTargetProblem,
  orcaCliVersionReader,
} from "./doctor-checks.js";
import { TargetListingError } from "./target-resolution.js";

const PINNED = "1.4.302";

describe("checkOrcaCli", () => {
  it("reports the pinned release as the same", () => {
    const check = checkOrcaCli({ status: "found", version: PINNED }, PINNED);

    expect(check).toEqual({
      found: true,
      version: PINNED,
      pinnedVersion: PINNED,
      comparedWithPin: "same",
      words: "Orca CLI 1.4.302: the release this server was built and tested against.",
    });
  });

  it("says a newer CLI's new commands need the full tier and may behave differently", () => {
    const check = checkOrcaCli({ status: "found", version: "1.5.0" }, PINNED);

    expect(check.comparedWithPin).toBe("newer");
    expect(check.words).toMatch(/newer than 1\.4\.302/);
    expect(check.words).toMatch(/unclassified, so only the full tier may run them/);
    expect(check.words).toMatch(/behave differently from what was tested/);
  });

  it("says an older CLI may lack commands", () => {
    const check = checkOrcaCli({ status: "found", version: "1.4.9" }, PINNED);

    expect(check.comparedWithPin).toBe("older");
    expect(check.words).toMatch(/older than 1\.4\.302.*may be missing/);
  });

  it("never calls two releases it cannot read the same", () => {
    const check = checkOrcaCli({ status: "found", version: "1.4.302" }, "dev");

    expect(check.comparedWithPin).toBe("unknown");
    expect(check.words).toMatch(/cannot be compared with dev.*major\.minor\.patch/);
  });

  it("reports a CLI that could not be started as not found", () => {
    const check = checkOrcaCli({ status: "not_found" }, PINNED);

    expect(check).toMatchObject({ found: false, comparedWithPin: "unknown" });
    expect(check.words).toMatch(/could not be started.*ORCA_CLI_PATH/);
    expect(check).not.toHaveProperty("version");
  });

  it("reports a CLI that gave no version as found but not comparable", () => {
    const check = checkOrcaCli({ status: "unreadable" }, PINNED);

    expect(check).toMatchObject({ found: true, comparedWithPin: "unknown" });
    expect(check.words).toMatch(/did not report a release version/);
  });
});

describe("describeTargetProblem", () => {
  it.each([
    ["target_unreachable", /could not be reached/],
    ["target_unauthenticated", /refused this server's pairing/],
    ["incompatible_protocol", /protocol version/],
    ["timeout", /ORCA_MCP_TARGET_TIMEOUT_MS/],
    ["not_supported", /does not support the status check/],
    ["cancelled", /cancelled/],
  ])("words %s from its code", (code, words) => {
    expect(describeTargetProblem(code)).toMatch(words);
  });

  it.each(["orca_error", "internal", "constructor"])("gives %s the general words", (code) => {
    expect(describeTargetProblem(code)).toBe(
      "The status check failed; the audit log records the failed call.",
    );
  });
});

describe("orcaCliVersionReader", () => {
  it("reads through the process-wide probe: a CLI path that does not exist is not found", async () => {
    // Nothing exists at this path, so no program runs: the spawn itself fails.
    const read = orcaCliVersionReader("/path/to/missing-orca-cli");

    expect(await read()).toEqual({ status: "not_found" });
  });
});

describe("describeListingFailure", () => {
  it("gives the backend's standard sentence for the code, not the failure's own message", () => {
    const failure = new TargetListingError("target_unreachable", "No runtime at /path/to/home.");

    expect(describeListingFailure(failure)).toEqual({
      code: "target_unreachable",
      words: `The targets could not be listed. ${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.target_unreachable}`,
    });
  });

  it("counts anything else as internal", () => {
    expect(describeListingFailure(new Error("fake-secret"))).toEqual({
      code: "internal",
      words: `The targets could not be listed. ${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal}`,
    });
  });
});
