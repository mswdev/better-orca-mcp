import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { OrcaBackendError } from "../../backend/errors.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { INSTALLED_LIST_PROBLEMS } from "../../catalog/installed/agent-context.js";
import { ensureDataLayout } from "../../config/data-layout.js";
import { loadOrcaPin } from "../../config/orca-pin.js";
import { LOCAL_TARGET_NAME, type LocalTarget, parseTargetName } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import { AllowedTargetRegistry } from "../../policy/access/allowed-target-registry.js";
import type { CliVersionReading } from "../../policy/access/doctor-checks.js";
import type { InstalledCatalogView } from "../../policy/access/installed-cli/installed-view.js";
import { INSTALLED_LIST_PROBLEM_WORDS } from "../../policy/access/installed-cli/installed-words.js";
import { type AuditEvent, isCallEvent } from "../../policy/audit-event.js";
import { createPolicyConfig, isTargetAllowed } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { PolicyGate } from "../../policy/gate.js";
import type { Tier } from "../../policy/tier.js";
import { loadCliFixture } from "../../test-support/cli-fakes.js";
import {
  denied,
  FakeBackend,
  FakePolicyGate,
  FakeTargetRegistry,
  failed,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  type ResourceClient,
  readJsonResource,
} from "../../test-support/gate/resource-client.js";
import {
  driftedAgentContext,
  FAKE_CLI_VERSION,
  failedView,
  fakeInstalledReader,
  listedCommand,
  viewOf,
} from "../../test-support/installed-cli.js";
import { SERVER_VERSION } from "../../version.js";
import type { ResourceRegistration } from "../_shared/resource-context.js";
import { DATA_DIRECTORY_NOT_SET, DATA_DIRECTORY_PRIVATE } from "./doctor-report.js";
import {
  createOrcaDoctorResource,
  MAX_DOCTOR_TARGETS,
  ORCA_DOCTOR_RESOURCE,
  ORCA_DOCTOR_RESOURCE_URI,
} from "./orca-doctor-resource.js";

const LOCAL: LocalTarget = { kind: "local", name: parseTargetName(LOCAL_TARGET_NAME) };
const PINNED = loadOrcaPin().version;
const STATUS_PAIRED = JSON.parse(loadCliFixture("status-paired").stdout).result;
/** Text an Orca failure may carry that the doctor must never show. */
const HOME_PATH = "/path/to/home/.config/orca";
const ADDRESS = "192.0.2.10";
const opened: ResourceClient[] = [];
const scratch: string[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
  for (const directory of scratch.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** What the server is built with; every field has a harmless default. */
interface DoctorSetup {
  readonly gate?: PolicyGate;
  readonly targets?: TargetRegistry;
  readonly variables?: Record<string, string>;
  readonly tier?: Tier;
  readonly cli?: CliVersionReading;
  readonly installed?: InstalledCatalogView;
  readonly resource?: ResourceRegistration;
}

/** Reads orca://doctor from a server built with the setup. */
async function readDoctor(setup: DoctorSetup = {}) {
  const cli = setup.cli ?? { status: "found", version: PINNED };
  const installed = fakeInstalledReader(setup.installed);
  const resource = createOrcaDoctorResource(
    () => async () => cli,
    () => installed.read,
  );
  const connection = await connectResourceClient({
    resources: [setup.resource ?? resource],
    gate: setup.gate ?? new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED)),
    targets: setup.targets ?? new FakeTargetRegistry([]),
    variables: setup.variables ?? {},
    tier: setup.tier ?? "full",
  });
  opened.push(connection);
  return readJsonResource(connection.client, ORCA_DOCTOR_RESOURCE_URI);
}

/** A new data directory laid out as the server lays it out at start. */
async function privateDataDirectory(): Promise<string> {
  const parent = mkdtempSync(join(tmpdir(), "doctor-resource-"));
  scratch.push(parent);
  const data = join(parent, "data");
  await ensureDataLayout(data);
  return data;
}

describe("orca://doctor", () => {
  it("reports the server, the CLI against the pin, the data directory and each target", async () => {
    const data = await privateDataDirectory();

    const { body, text } = await readDoctor({
      targets: new FakeTargetRegistry([pairedTarget("alpha")]),
      variables: { ORCA_MCP_DATA_DIR: data, ORCA_MCP_TIER: "message" },
      tier: "observe",
    });

    expect(body).toEqual({
      server: {
        version: SERVER_VERSION,
        transport: "stdio",
        serverTier: "message",
        callerTier: "observe",
      },
      orcaCli: {
        found: true,
        version: PINNED,
        pinnedVersion: PINNED,
        comparedWithPin: "same",
        words: `Orca CLI ${PINNED}: the release this server was built and tested against.`,
      },
      installedCli: {
        compared: true,
        version: FAKE_CLI_VERSION,
        unavailable: 0,
        installedOnly: 0,
        droppedNames: 0,
        words: "The installed Orca CLI's own command list matches this server's catalog.",
      },
      dataDirectory: {
        configured: true,
        ok: true,
        states: { root: "private", orca: "private", audit: "private", oauth: "private" },
        words: DATA_DIRECTORY_PRIVATE,
      },
      targets: [
        {
          name: "alpha",
          kind: "paired",
          healthy: true,
          reachable: true,
          authenticated: true,
          protocolCompatible: true,
          orcaVersion: PINNED,
          comparedWithPinnedRelease: "same",
          // The recorded status keeps only three of the runtime's capabilities.
          missingCapabilities: ["question_answers", "item_detail"],
        },
      ],
    });
    expect(text).not.toContain(data);
  });

  it("is listed by resources/list as JSON, and reads nothing until read", async () => {
    let reads = 0;
    const installed = fakeInstalledReader();
    const connection = await connectResourceClient({
      resources: [
        createOrcaDoctorResource(
          () => async () => {
            reads += 1;
            return { status: "not_found" };
          },
          () => installed.read,
        ),
      ],
      gate: new FakePolicyGate(() => denied("tier")),
      targets: new FakeTargetRegistry([]),
    });
    opened.push(connection);

    const { resources } = await connection.client.listResources();

    expect(resources).toEqual([
      expect.objectContaining({
        uri: ORCA_DOCTOR_RESOURCE_URI,
        name: "orca-doctor",
        mimeType: "application/json",
      }),
    ]);
    expect(reads).toBe(0);
  });

  it("words a failed target from its code, never with Orca's message", async () => {
    const message = `No runtime at ${HOME_PATH} or ${ADDRESS}:6768`;
    const gate = new FakePolicyGate(() => failed("target_unreachable", { orcaMessage: message }));

    const { body, text } = await readDoctor({
      gate,
      targets: new FakeTargetRegistry([LOCAL]),
    });

    expect(body.targets).toEqual([
      {
        name: "local",
        kind: "local",
        healthy: false,
        reachable: false,
        authenticated: false,
        problem: {
          code: "target_unreachable",
          words:
            "Orca on this target could not be reached: it is not running, or the network path to it is down.",
        },
      },
    ]);
    expect(text).not.toContain(HOME_PATH);
    expect(text).not.toContain(ADDRESS);
  });

  it("says in the body when the gate refused a check, in the words a tool would use", async () => {
    const gate = new FakePolicyGate(() => denied("denied_by_pattern", "Denied by the operator."));

    const { body } = await readDoctor({
      gate,
      targets: new FakeTargetRegistry([pairedTarget("alpha")]),
    });

    expect(body.targets).toEqual([
      {
        name: "alpha",
        kind: "paired",
        notChecked: { reason: "denied_by_pattern", message: "Denied by the operator." },
      },
    ]);
  });

  it("says a target this server never asked was not checked, with no reachability and no flag", async () => {
    const gate = new FakePolicyGate(() => failed("timeout", { serverNeverStarted: true }));

    const { body, text } = await readDoctor({
      gate,
      targets: new FakeTargetRegistry([pairedTarget("alpha")]),
    });

    expect(body.targets).toEqual([
      {
        name: "alpha",
        kind: "paired",
        notChecked: {
          reason: "not_asked",
          message:
            "This server had no free slot for an Orca CLI process, so the target was not asked.",
        },
      },
    ]);
    expect(text).not.toMatch(/serverNeverStarted/);
  });

  it("checks targets as this resource, through the gate", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));

    await readDoctor({ gate, targets: new FakeTargetRegistry([pairedTarget("alpha")]) });

    expect(gate.calls.map((call) => [call.tool, call.origin, call.operation.name])).toEqual([
      ["orca-doctor", "resource", "status"],
    ]);
  });

  it("still reports the CLI and data directory when the targets cannot be listed", async () => {
    const failure = new OrcaBackendError({ code: "target_unreachable", message: HOME_PATH });

    const { body, text } = await readDoctor({
      targets: new FakeTargetRegistry([], failure),
      cli: { status: "not_found" },
    });

    expect(body).toMatchObject({
      orcaCli: { found: false, comparedWithPin: "unknown" },
      dataDirectory: { configured: false, words: DATA_DIRECTORY_NOT_SET },
      targets: [],
      targetsUnavailable: {
        code: "target_unreachable",
        words:
          "The targets could not be listed. The target's Orca could not be reached; if the connection was lost during the call, it may have taken effect.",
      },
    });
    expect(text).not.toContain(HOME_PATH);
  });

  it("names each part of the data directory that is not private, without its path", async () => {
    const data = await privateDataDirectory();
    rmSync(join(data, "audit"), { recursive: true });

    const { body, text } = await readDoctor({ variables: { ORCA_MCP_DATA_DIR: data } });

    expect(body.dataDirectory).toEqual({
      configured: true,
      ok: false,
      states: { root: "private", orca: "private", audit: "missing", oauth: "private" },
      words:
        "its audit subdirectory (the audit log) is missing; the server creates it at start, so it was removed or never created.",
    });
    expect(text).not.toContain(data);
  });

  it("says what a newer CLI means", async () => {
    const { body } = await readDoctor({ cli: { status: "found", version: "99.0.0" } });

    expect(body.orcaCli).toMatchObject({
      comparedWithPin: "newer",
      words: expect.stringMatching(/unclassified, so only the full tier may run them/),
    });
  });

  it("reads the configured CLI by default: one that does not exist is not found", async () => {
    // Nothing exists at this path, so no program runs: the spawn itself fails.
    const variables = { ORCA_CLI_PATH: "/path/to/missing-orca-cli" };

    const { body } = await readDoctor({ resource: ORCA_DOCTOR_RESOURCE, variables });

    expect(body.orcaCli).toMatchObject({ found: false });
    expect(body.installedCli).toMatchObject({ compared: false, problem: "no_cli" });
  });

  it.each(INSTALLED_LIST_PROBLEMS)(
    "warns in fixed words when the CLI's own command list could not be read: %s",
    async (problem) => {
      const { body } = await readDoctor({ installed: failedView(problem) });

      expect(body.installedCli).toEqual({
        compared: false,
        problem,
        words: INSTALLED_LIST_PROBLEM_WORDS[problem],
      });
    },
  );

  it("says what differs between the CLI's own command list and the catalog", async () => {
    const context = driftedAgentContext({
      add: [listedCommand("worktree teleport")],
      drop: ["worktree list"],
    });

    const { body } = await readDoctor({ installed: viewOf(context) });

    expect(body.installedCli).toMatchObject({
      compared: true,
      unavailable: 1,
      installedOnly: 1,
      words: expect.stringContaining("differs from this server's catalog"),
    });
  });

  it("keeps within the output limit and counts the targets left out", async () => {
    const limit = 2048;
    const many = Array.from({ length: 30 }, (_, index) => pairedTarget(`target-${index}`));

    const { body, text } = await readDoctor({
      targets: new FakeTargetRegistry(many),
      variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limit) },
    });

    const listed = (body.targets as unknown[]).length;
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(limit);
    expect(listed).toBeGreaterThan(0);
    expect(body.omittedCount).toBe(30 - listed);
  });

  it("checks at most its limit of targets and counts the rest", async () => {
    const many = Array.from({ length: MAX_DOCTOR_TARGETS + 3 }, (_, index) =>
      pairedTarget(`target-${index}`),
    );
    const gate = new FakePolicyGate((call) => succeeded(call, STATUS_PAIRED));

    const { body } = await readDoctor({ gate, targets: new FakeTargetRegistry(many) });

    expect(gate.calls).toHaveLength(MAX_DOCTOR_TARGETS);
    expect(body.omittedCount).toBe(3);
  });
});

describe("orca://doctor through the real policy gate", () => {
  it("never shows or checks a target outside the caller's allow-list", async () => {
    const events: AuditEvent[] = [];
    const backend = new FakeBackend(() => STATUS_PAIRED);
    const config = createPolicyConfig({
      ORCA_MCP_TIER: "observe",
      ORCA_MCP_TARGETS: ["alpha"],
      ORCA_MCP_DENY: undefined,
    });
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config,
      router: backend,
      audit: { record: async (event) => void events.push(event) },
    });
    const targets = new AllowedTargetRegistry(
      new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("hidden-prod")]),
      (name) => isTargetAllowed(config, name),
    );

    const { body, text } = await readDoctor({ gate, targets, tier: "observe" });

    expect(body.targets).toEqual([expect.objectContaining({ name: "alpha", healthy: true })]);
    expect(text).not.toContain("hidden-prod");
    expect(backend.requests.map((request) => request.target.name)).toEqual(["alpha"]);
    expect(
      events.filter(isCallEvent).map((event) => [event.kind, event.call.tool, event.call.origin]),
    ).toEqual([
      ["decision", "orca-doctor", "resource"],
      ["outcome", "orca-doctor", "resource"],
    ]);
  });
});
