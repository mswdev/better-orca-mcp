import { describe, expect, it } from "vitest";
import { OrcaBackendError } from "../../backend/errors.js";
import { FakeTargetRegistry, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { AllowedTargetRegistry } from "./allowed-target-registry.js";
import {
  listVisibleTargets,
  MAX_NAMED_TARGETS,
  resolveTarget,
  resolveTargets,
  TargetListingError,
  UnknownTargetError,
} from "./target-resolution.js";

const ALPHA = pairedTarget("alpha");
const BETA = pairedTarget("beta");
const SECRET_NAME = "hidden-prod";

/** The registry a client sees: `hidden-prod` exists but is outside the allow-list. */
function filteredRegistry(): AllowedTargetRegistry {
  const all = new FakeTargetRegistry([ALPHA, pairedTarget(SECRET_NAME), BETA]);
  return new AllowedTargetRegistry(all, (name) => name !== SECRET_NAME);
}

/** The error a promise rejects with. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (error: unknown) => error,
  );
}

describe("resolveTarget", () => {
  it("resolves a name the client may use", async () => {
    expect(await resolveTarget(filteredRegistry(), "beta")).toEqual(BETA);
  });

  it("gives the same unknown-target error for a filtered name and a name nobody has", async () => {
    const filtered = await rejectionOf(resolveTarget(filteredRegistry(), SECRET_NAME));
    const missing = await rejectionOf(resolveTarget(filteredRegistry(), "nobody"));

    expect(filtered).toBeInstanceOf(UnknownTargetError);
    expect(filtered).toEqual(missing);
    expect((filtered as UnknownTargetError).message).toBe(
      "Unknown target. Targets available to this client: alpha, beta.",
    );
    expect((filtered as UnknownTargetError).availableTargets).toEqual(["alpha", "beta"]);
  });

  it("never names the filtered target or echoes the name sent", async () => {
    const error = await rejectionOf(resolveTarget(filteredRegistry(), SECRET_NAME));

    expect(JSON.stringify(error)).not.toContain(SECRET_NAME);
    expect((error as Error).message).not.toContain(SECRET_NAME);
  });

  it("says so when no target is available", async () => {
    const error = await rejectionOf(resolveTarget(new FakeTargetRegistry([]), "alpha"));

    expect((error as Error).message).toBe(
      "Unknown target. No targets are available to this client.",
    );
  });

  it("lists at most the named-target limit and counts the rest", async () => {
    const many = Array.from({ length: MAX_NAMED_TARGETS + 2 }, (_, index) =>
      pairedTarget(`t${index}`),
    );

    const error = await rejectionOf(resolveTarget(new FakeTargetRegistry(many), "nobody"));

    expect((error as Error).message).toMatch(/t9, and 2 more\.$/);
  });
});

describe("resolveTargets", () => {
  it("resolves every visible target when no name is given", async () => {
    expect(await resolveTargets(filteredRegistry(), undefined)).toEqual([ALPHA, BETA]);
  });

  it("resolves the one target named", async () => {
    expect(await resolveTargets(filteredRegistry(), "alpha")).toEqual([ALPHA]);
  });
});

describe("listVisibleTargets", () => {
  it("keeps a backend error's code and message when the targets cannot be listed", async () => {
    const failure = new OrcaBackendError({ code: "backend_unavailable", message: "No Orca CLI." });

    const error = await rejectionOf(listVisibleTargets(new FakeTargetRegistry([], failure)));

    expect(error).toBeInstanceOf(TargetListingError);
    expect(error).toMatchObject({
      code: "backend_unavailable",
      message: "The targets could not be listed. No Orca CLI.",
    });
  });

  it("reports any other failure as internal, without its message", async () => {
    const failure = new Error("raw output with /path/to/secret");

    const error = await rejectionOf(listVisibleTargets(new FakeTargetRegistry([], failure)));

    expect(error).toMatchObject({ code: "internal" });
    expect((error as Error).message).not.toContain("/path/to/secret");
  });
});
