import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { CliArgs, CliFlags } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { LOCAL_PATH_FLAGS } from "../../catalog/local-path-flags.js";
import { type OperationAddress, parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget, type Target } from "../../fleet/target.js";
import { FakeBackend, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent } from "../audit-event.js";
import type { PolicyCall } from "../gate.js";
import { TIERS, type Tier, type TransportMode } from "../tier.js";
import { MAX_DESCRIBED_ARGUMENT_ERRORS } from "./argument-check.js";
import { authorize } from "./authorize.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate } from "./policy-gate.js";

/**
 * The gate's argument rules, decided by `authorize` with the checked-in classification and the
 * pinned catalog, in both transports and on both kinds of target. Every rule is a denial with its
 * own reason, so `AuditedPolicyGate` records it like any other decision.
 */

const LOCAL = createLocalTarget();
const PAIRED = pairedTarget("paired");
const MODES: readonly TransportMode[] = ["stdio", "http"];
const SEND = parseOperationAddress("cli:orchestration send");
const DRIVE_UPLOAD = parseOperationAddress("cli:drive upload");
const WORKTREE_LIST = parseOperationAddress("cli:worktree list");
const HANDLE = "term_00000000-0000-4000-8000-000000000001";
const PLAIN_MAIL = { to: HANDLE, subject: "Status", body: "hello" } as const;
/** A value a refusal must never repeat. */
const SECRET_LOOKING_VALUE = "orca-value-never-repeated";

/** The server's lookup and a policy config whose server tier allows everything. */
const DEPENDENCIES = {
  lookup: getClassificationLookup(),
  config: createPolicyConfig({
    ORCA_MCP_TIER: "full",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: undefined,
  }),
};

/** Flags as a client could send them, past the type that refuses target-selection flags. */
function rawFlags(flags: Readonly<Record<string, string | true>>): CliFlags {
  return flags as CliFlags;
}

/** One call, described by what varies between tests. */
interface CallShape {
  readonly tier: Tier;
  readonly mode: TransportMode;
  readonly target: Target;
  readonly operation: OperationAddress;
  readonly args: { readonly flags?: CliFlags; readonly positionals?: readonly string[] };
}

/** A tool's call with CLI arguments. */
function buildCall(shape: CallShape): PolicyCall {
  const args: CliArgs = {
    kind: "cli",
    positionals: shape.args.positionals ?? [],
    flags: shape.args.flags ?? {},
  };
  return {
    auth: { scheme: shape.mode === "stdio" ? "stdio" : "bearer", clientId: "c", tier: shape.tier },
    mode: shape.mode,
    tool: "orca_test",
    origin: "tool",
    target: shape.target,
    operation: shape.operation,
    args,
    options: { answerRun: new AnswerTurns().open() },
  };
}

/** Every tier in both modes, on one target. */
function everyTierAndMode(target: Target): Array<[Tier, TransportMode, Target]> {
  return TIERS.flatMap((tier) =>
    MODES.map((mode): [Tier, TransportMode, Target] => [tier, mode, target]),
  );
}

describe("the gate validates every CLI call's arguments", () => {
  it.each<readonly [string, CallShape["args"]]>([
    ["an unknown flag", { flags: { ...PLAIN_MAIL, "not-a-flag": SECRET_LOOKING_VALUE } }],
    ["a backend-owned flag", { flags: { ...PLAIN_MAIL, json: true } }],
    ["a value for a switch", { flags: { ...PLAIN_MAIL, interrupt: SECRET_LOOKING_VALUE } }],
    ["a switch for a valued flag", { flags: { ...PLAIN_MAIL, subject: true } }],
    ["the sender, which the server sets", { flags: { ...PLAIN_MAIL, from: SECRET_LOOKING_VALUE } }],
    ["a target-selection flag", { flags: rawFlags({ ...PLAIN_MAIL, environment: "x" }) }],
    ["a positional", { flags: PLAIN_MAIL, positionals: [SECRET_LOOKING_VALUE] }],
  ])("refuses %s in every tier, mode and target kind", async (_label, args) => {
    const shapes = [...everyTierAndMode(LOCAL), ...everyTierAndMode(PAIRED)];

    const decisions = await Promise.all(
      shapes.map(([tier, mode, target]) =>
        authorize(buildCall({ tier, mode, target, operation: SEND, args }), DEPENDENCIES),
      ),
    );

    for (const decision of decisions) {
      expect(decision).toMatchObject({ allowed: false, reason: "arguments_refused" });
      expect(JSON.stringify(decision)).not.toContain(SECRET_LOOKING_VALUE);
    }
  });

  it.each<readonly [string, string, CliFlags]>([
    ["get", "--what cdp-url", { what: "CDP-URL" }],
    ["exec", "--command that holds cdp-url anywhere", { command: "get  'cdp_url'" }],
  ])(
    "refuses %s %s, the browser's debugging address, in every tier, mode and target kind",
    async (command, described, flags) => {
      const operation = parseOperationAddress(`cli:${command}`);
      const shapes = [...everyTierAndMode(LOCAL), ...everyTierAndMode(PAIRED)];

      const decisions = await Promise.all(
        shapes.map(([tier, mode, target]) =>
          authorize(buildCall({ tier, mode, target, operation, args: { flags } }), DEPENDENCIES),
        ),
      );

      for (const decision of decisions) {
        expect(decision).toMatchObject({ allowed: false, reason: "arguments_refused" });
        expect(JSON.stringify(decision)).toContain(described);
      }
    },
  );

  it("lets exec run any other agent-browser command", async () => {
    const operation = parseOperationAddress("cli:exec");
    const args = { flags: { command: "get title" } };

    const decision = await authorize(
      buildCall({ tier: "full", mode: "stdio", target: LOCAL, operation, args }),
      DEPENDENCIES,
    );

    expect(decision).toMatchObject({ allowed: true });
  });

  it("names the refused flag in the message, and never its value", async () => {
    const args = { flags: { ...PLAIN_MAIL, "not-a-flag": SECRET_LOOKING_VALUE } };

    const decision = await authorize(
      buildCall({ tier: "full", mode: "stdio", target: LOCAL, operation: SEND, args }),
      DEPENDENCIES,
    );

    expect(decision).toMatchObject({
      message:
        "The arguments do not fit this operation at the Orca release this server was built for. --not-a-flag is not a flag of this command.",
    });
  });

  it("leads the message for a command or a method refused whole with that, not with the arguments", async () => {
    const approve = buildCall({
      tier: "full",
      mode: "stdio",
      target: LOCAL,
      operation: parseOperationAddress("cli:orchestration approve"),
      args: {},
    });
    const method = {
      ...approve,
      operation: parseOperationAddress("rpc:orchestration.approvalAnswer"),
      args: { kind: "rpc", params: {} },
    } as const;

    const decisions = [
      await authorize(approve, DEPENDENCIES),
      await authorize(method, DEPENDENCIES),
    ];

    for (const decision of decisions) {
      expect(decision).toMatchObject({ allowed: false, reason: "arguments_refused" });
      expect(decision.allowed ? "" : decision.message).toMatch(
        /^This server refuses this operation in every tier, whatever its arguments\. .*only through orca_agent_respond/,
      );
    }
  });

  it("names a few refused arguments and counts the rest", async () => {
    const extra = Object.fromEntries(
      ["a-1", "a-2", "a-3", "a-4", "a-5"].map((name) => [name, "x"]),
    );
    const args = { flags: { ...PLAIN_MAIL, ...extra } };

    const decision = await authorize(
      buildCall({ tier: "full", mode: "stdio", target: LOCAL, operation: SEND, args }),
      DEPENDENCIES,
    );

    const named = 5 - MAX_DESCRIBED_ARGUMENT_ERRORS;
    expect(decision).toMatchObject({ allowed: false, reason: "arguments_refused" });
    expect(decision.allowed ? "" : decision.message).toMatch(new RegExp(`\\(${named} more\\.\\)$`));
  });

  it("allows the same call with arguments the catalog accepts", async () => {
    const shapes = [...everyTierAndMode(LOCAL), ...everyTierAndMode(PAIRED)].filter(
      ([tier]) => tier !== "observe",
    );

    const decisions = await Promise.all(
      shapes.map(([tier, mode, target]) =>
        authorize(
          buildCall({ tier, mode, target, operation: SEND, args: { flags: PLAIN_MAIL } }),
          DEPENDENCIES,
        ),
      ),
    );

    expect(decisions.every((decision) => decision.allowed)).toBe(true);
  });

  it("refuses a command Orca runs outside its parser, with or without the catalog entry", async () => {
    const teams = parseOperationAddress("cli:claude-teams");
    const bridge = parseOperationAddress("cli:mcp stdio-bridge");
    const shape = { tier: "full", mode: "stdio", target: LOCAL, args: {} } as const;

    const decisions = await Promise.all(
      [teams, bridge].map((operation) =>
        authorize(buildCall({ ...shape, operation }), DEPENDENCIES),
      ),
    );

    expect(decisions).toEqual([
      expect.objectContaining({ allowed: false, reason: "arguments_refused" }),
      expect.objectContaining({ allowed: false, reason: "arguments_refused" }),
    ]);
  });

  it("does not check a request without arguments, or with RPC arguments", async () => {
    const shape = { tier: "full", mode: "stdio", target: PAIRED, operation: SEND } as const;
    const { args: _args, ...withoutArgs } = buildCall({ ...shape, args: {} });
    const rpc = { ...withoutArgs, args: { kind: "rpc", params: {} } } as const;

    expect(await authorize(withoutArgs, DEPENDENCIES)).toMatchObject({ allowed: true });
    expect(await authorize(rpc, DEPENDENCIES)).toMatchObject({ allowed: true });
  });

  it("records a refusal of the arguments as a denial in the audit log, and runs nothing", async () => {
    const events: AuditEvent[] = [];
    const backend = new FakeBackend(() => ({ ok: true }));
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      ...DEPENDENCIES,
      router: backend,
      audit: { record: async (event) => void events.push(event) },
    });
    const args = { flags: { ...PLAIN_MAIL, "not-a-flag": SECRET_LOOKING_VALUE } };

    const execution = await gate.execute(
      buildCall({ tier: "full", mode: "http", target: PAIRED, operation: SEND, args }),
    );

    expect(execution.status).toBe("denied");
    expect(backend.requests).toEqual([]);
    expect(events.map((event) => event.kind)).toEqual(["decision"]);
    expect(events[0]).toMatchObject({ decision: { allowed: false, reason: "arguments_refused" } });
  });
});

describe("a command the pinned catalog does not have", () => {
  const UNCATALOGUED = parseOperationAddress("cli:not-a-command");

  it.each(TIERS)("is refused over HTTP in the %s tier, with or without arguments", async (tier) => {
    const call = buildCall({
      tier,
      mode: "http",
      target: PAIRED,
      operation: UNCATALOGUED,
      args: {},
    });
    const { args: _args, ...withoutArgs } = call;

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({ reason: "uncatalogued_over_http" });
    expect(await authorize(withoutArgs, DEPENDENCIES)).toMatchObject({
      reason: "uncatalogued_over_http",
    });
  });

  it.each(TIERS)(
    "stays unclassified over stdio in the %s tier: only full runs it",
    async (tier) => {
      const call = buildCall({
        tier,
        mode: "stdio",
        target: LOCAL,
        operation: UNCATALOGUED,
        args: {},
      });

      const decision = await authorize(call, DEPENDENCIES);

      const expected = tier === "full" ? { allowed: true } : { reason: "unclassified" };
      expect(decision).toMatchObject(expected);
    },
  );

  it("is refused over HTTP even on the local target", async () => {
    const call = buildCall({
      tier: "full",
      mode: "http",
      target: LOCAL,
      operation: UNCATALOGUED,
      args: {},
    });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({ reason: "uncatalogued_over_http" });
  });
});

describe("a flag that opens a path on this server's machine", () => {
  const BODY_FILE = { ...PLAIN_MAIL, "body-file": SECRET_LOOKING_VALUE };

  it.each([
    ...everyTierAndMode(LOCAL).filter(([, mode]) => mode === "http"),
    ...everyTierAndMode(PAIRED).filter(([, mode]) => mode === "http"),
  ])("is refused over HTTP in the %s tier on %s %o", async (tier, mode, target) => {
    const call = buildCall({ tier, mode, target, operation: SEND, args: { flags: BODY_FILE } });

    const decision = await authorize(call, DEPENDENCIES);

    expect(decision).toMatchObject({ allowed: false, reason: "local_path_over_http" });
    expect(JSON.stringify(decision)).not.toContain(SECRET_LOOKING_VALUE);
  });

  it.each(TIERS)("is refused over stdio on a paired target in the %s tier", async (tier) => {
    const call = buildCall({
      tier,
      mode: "stdio",
      target: PAIRED,
      operation: SEND,
      args: { flags: BODY_FILE },
    });

    const decision = await authorize(call, DEPENDENCIES);

    expect(decision).toMatchObject({ allowed: false, reason: "arguments_refused" });
    expect(decision.allowed ? "" : decision.message).toContain("--body-file opens a file");
  });

  it.each([
    ["observe", { allowed: false, reason: "tier", operationClass: "exec" }],
    ["message", { allowed: false, reason: "tier", operationClass: "exec" }],
    ["full-confirm", { allowed: true, operationClass: "exec" }],
    ["full", { allowed: true, operationClass: "exec" }],
  ] as const)("is at least exec over stdio on local, in the %s tier", async (tier, expected) => {
    const call = buildCall({
      tier,
      mode: "stdio",
      target: LOCAL,
      operation: SEND,
      args: { flags: BODY_FILE },
    });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject(expected);
  });

  it("keeps a stricter class on local over stdio", async () => {
    const call = buildCall({
      tier: "full",
      mode: "stdio",
      target: LOCAL,
      operation: parseOperationAddress("cli:calendar create"),
      args: { flags: { "body-file": "event.json" } },
    });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({ operationClass: "destructive" });
  });

  it("covers the positional form of a local-path flag", async () => {
    const byPosition = { positionals: [SECRET_LOOKING_VALUE] };
    const shape = { tier: "full", operation: DRIVE_UPLOAD, args: byPosition } as const;

    const overHttp = await authorize(
      buildCall({ ...shape, mode: "http", target: PAIRED }),
      DEPENDENCIES,
    );
    const onPaired = await authorize(
      buildCall({ ...shape, mode: "stdio", target: PAIRED }),
      DEPENDENCIES,
    );
    const onLocal = await authorize(
      buildCall({ ...shape, mode: "stdio", target: LOCAL }),
      DEPENDENCIES,
    );

    expect(overHttp).toMatchObject({ allowed: false, reason: "local_path_over_http" });
    expect(onPaired).toMatchObject({ allowed: false, reason: "arguments_refused" });
    expect(onLocal).toMatchObject({ allowed: true, operationClass: "exec" });
  });

  it("refuses every local-path row over HTTP, by flag and, where it has one, by position", async () => {
    const catalog = getCliCatalog();
    const calls = LOCAL_PATH_FLAGS.flatMap((row) => {
      const operation = parseOperationAddress(`cli:${row.command}`);
      const positionals = catalog.findCommand(row.command)?.positionals ?? [];
      const index = positionals.indexOf(row.flag);
      const byFlag = { flags: { [row.flag]: "a.txt" } };
      const byPosition = { positionals: positionals.slice(0, index + 1).map(() => "a.txt") };
      const shapes = index < 0 ? [byFlag] : [byFlag, byPosition];
      return shapes.map((args) =>
        buildCall({ tier: "full", mode: "http", target: PAIRED, operation, args }),
      );
    });

    const decisions = await Promise.all(calls.map((call) => authorize(call, DEPENDENCIES)));

    expect(decisions.length).toBeGreaterThan(LOCAL_PATH_FLAGS.length);
    expect(decisions.filter((decision) => decision.allowed)).toEqual([]);
    expect(new Set(decisions.map((decision) => !decision.allowed && decision.reason))).toEqual(
      new Set(["local_path_over_http"]),
    );
  });

  it("leaves a call without a local-path flag at its own class over stdio on local", async () => {
    const call = buildCall({
      tier: "observe",
      mode: "stdio",
      target: LOCAL,
      operation: WORKTREE_LIST,
      args: {},
    });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({
      allowed: true,
      operationClass: "read",
    });
  });

  it("records the raised class in the audit log", async () => {
    const events: AuditEvent[] = [];
    const gate = new AuditedPolicyGate({
      turns: new AnswerTurns(),
      ...DEPENDENCIES,
      router: new FakeBackend(() => ({ ok: true })),
      audit: { record: async (event) => void events.push(event) },
    });
    const call = buildCall({
      tier: "full",
      mode: "stdio",
      target: LOCAL,
      operation: SEND,
      args: { flags: BODY_FILE },
    });

    await gate.execute(call);

    expect(events.map((event) => event.kind)).toEqual(["decision", "outcome"]);
    expect(events[0]).toMatchObject({ decision: { allowed: true, operationClass: "exec" } });
    expect(events[1]).toMatchObject({ operationClass: "exec" });
  });
});

describe("the operator's refusals come first", () => {
  it("refuses a target outside the allow-list before looking at the arguments", async () => {
    const dependencies = {
      ...DEPENDENCIES,
      config: createPolicyConfig({
        ORCA_MCP_TIER: "full",
        ORCA_MCP_TARGETS: ["other"],
        ORCA_MCP_DENY: undefined,
      }),
    };
    const args = { flags: { ...PLAIN_MAIL, "not-a-flag": "x" } };

    const decision = await authorize(
      buildCall({ tier: "full", mode: "http", target: PAIRED, operation: SEND, args }),
      dependencies,
    );

    expect(decision).toMatchObject({ allowed: false, reason: "target_not_allowed" });
  });
});

describe("the rows that open a local path only through some flags", () => {
  const READ_ROWS = ["drive read", "gmail read", "slack read"];

  it.each(READ_ROWS)(
    "%s is read without a download flag, in every mode and target kind",
    async (name) => {
      const operation = parseOperationAddress(`cli:${name}`);
      const shapes = [...everyTierAndMode(LOCAL), ...everyTierAndMode(PAIRED)].filter(
        ([tier]) => tier === "observe",
      );

      const decisions = await Promise.all(
        shapes.map(([tier, mode, target]) =>
          authorize(
            buildCall({ tier, mode, target, operation, args: { positionals: ["ref-1"] } }),
            DEPENDENCIES,
          ),
        ),
      );

      expect(
        decisions.every((decision) => decision.allowed && decision.operationClass === "read"),
      ).toBe(true);
    },
  );

  it.each(READ_ROWS)(
    "%s with --download is exec on local over stdio, refused elsewhere",
    async (name) => {
      const operation = parseOperationAddress(`cli:${name}`);
      const args = { positionals: ["ref-1"], flags: { download: "file-1" } };

      const atObserve = await authorize(
        buildCall({ tier: "observe", mode: "stdio", target: LOCAL, operation, args }),
        DEPENDENCIES,
      );
      const atFull = await authorize(
        buildCall({ tier: "full", mode: "stdio", target: LOCAL, operation, args }),
        DEPENDENCIES,
      );
      const onPaired = await authorize(
        buildCall({ tier: "full", mode: "stdio", target: PAIRED, operation, args }),
        DEPENDENCIES,
      );
      const overHttp = await authorize(
        buildCall({ tier: "full", mode: "http", target: PAIRED, operation, args }),
        DEPENDENCIES,
      );

      expect(atObserve).toMatchObject({ allowed: false, reason: "tier", operationClass: "exec" });
      expect(atFull).toMatchObject({ allowed: true, operationClass: "exec" });
      expect(onPaired).toMatchObject({ allowed: false, reason: "arguments_refused" });
      expect(overHttp).toMatchObject({ allowed: false, reason: "local_path_over_http" });
    },
  );

  it.each([
    ["drive upload", "write", { positionals: ["/path/to/data/a.pdf"] }],
    ["gmail draft", "write", { flags: { to: "a@example.com", body: "hi", attach: "a.pdf" } }],
  ] as const)(
    "%s is %s, and every local-path call of it is exec on local",
    async (name, cls, args) => {
      const operation = parseOperationAddress(`cli:${name}`);

      const onLocal = await authorize(
        buildCall({ tier: "full", mode: "stdio", target: LOCAL, operation, args }),
        DEPENDENCIES,
      );
      const withoutArgs = await authorize(
        {
          ...buildCall({ tier: "full", mode: "stdio", target: PAIRED, operation, args: {} }),
          args: undefined,
        },
        DEPENDENCIES,
      );

      expect(onLocal).toMatchObject({ allowed: true, operationClass: "exec" });
      expect(withoutArgs).toMatchObject({ allowed: true, operationClass: cls });
    },
  );

  it("allows gmail draft without a local path on a paired target over HTTP, at its own class", async () => {
    const operation = parseOperationAddress("cli:gmail draft");
    const args = { flags: { to: "a@example.com", subject: "Status", body: "hi" } };

    const decision = await authorize(
      buildCall({ tier: "full-confirm", mode: "http", target: PAIRED, operation, args }),
      DEPENDENCIES,
    );

    expect(decision).toMatchObject({ allowed: true, operationClass: "write" });
  });

  it("keeps plugin shot self: it always writes a picture on this machine", async () => {
    const operation = parseOperationAddress("cli:plugin shot");
    const args = { positionals: ["acme.dusk"] };

    const overHttp = await authorize(
      buildCall({ tier: "full", mode: "http", target: PAIRED, operation, args }),
      DEPENDENCIES,
    );

    expect(overHttp).toMatchObject({ allowed: false, operationClass: "self" });
  });
});
