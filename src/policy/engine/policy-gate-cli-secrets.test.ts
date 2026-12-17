import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { OrcaBackendError } from "../../backend/errors.js";
import type { CliArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import type { ExecutionHost } from "../../fleet/execution-host.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import { AuditLog, type AuditLogger } from "../audit/audit-log.js";
import type { AuditEvent, AuditSink } from "../audit-event.js";
import type { PolicyCall } from "../gate.js";
import type { Tier } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate } from "./policy-gate.js";

/*
 * A CLI call's secret flags (`SECRET_FLAGS` in the catalog) through the real gate: the audit
 * record and the log line keep each flag's name with the marker in place of its value, allowed or
 * refused, and the call's own answer and errors lose the value, as an `rpc:` call's do.
 */

const REDACTED = "[redacted]";
const SECRET = "FAKE-secret-value-7c2d";
const OTHER_SECRET = "FAKE-second-value-9e4a";
const SSH_HOST: ExecutionHost = { kind: "ssh", id: "box-1" };

/** An audit sink that keeps every event. */
class RecordingAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  async record(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}

/** A logger that keeps every line the audit log writes. */
class RecordingLogger implements AuditLogger {
  readonly infos: object[] = [];

  info(fields: object): void {
    this.infos.push(fields);
  }

  error(): void {}
}

/** The real gate at the full tier, with a fake backend and an audit sink. */
function gateOver(audit: AuditSink, answer: () => unknown = () => ({ ok: true })) {
  const backend = new FakeBackend(answer);
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit,
  });
  return { gate, backend };
}

/** One `cli:` call at a tier. */
function cliCall(operation: string, args: Omit<CliArgs, "kind">, tier: Tier = "full"): PolicyCall {
  return {
    auth: { scheme: "stdio", clientId: "stdio", tier },
    mode: "stdio",
    tool: "orca_run_write",
    origin: "tool",
    target: createLocalTarget(),
    operation: parseOperationAddress(`cli:${operation}`),
    args: { kind: "cli", ...args },
    options: { answerRun: new AnswerTurns().open() },
  };
}

/** One secret flag, with a value for it and what the record keeps of that value. */
interface SecretFlagCase {
  readonly command: string;
  readonly flag: string;
  readonly value: string;
  readonly recorded: string;
  /** A flag of the same command that is not secret, with a value. */
  readonly plain: readonly [string, string];
}

const CASES: readonly SecretFlagCase[] = [
  {
    command: "set credentials",
    flag: "pass",
    value: SECRET,
    recorded: REDACTED,
    plain: ["user", "ann"],
  },
  {
    command: "cookie set",
    flag: "value",
    value: SECRET,
    recorded: REDACTED,
    plain: ["name", "sid"],
  },
  {
    command: "storage local set",
    flag: "value",
    value: SECRET,
    recorded: REDACTED,
    plain: ["key", "k"],
  },
  {
    command: "storage session set",
    flag: "value",
    value: SECRET,
    recorded: REDACTED,
    plain: ["key", "k"],
  },
  {
    command: "set headers",
    flag: "headers",
    value: `{"X-Trace":"${SECRET}"}`,
    recorded: REDACTED,
    plain: ["page", "p-1"],
  },
  {
    command: "bot tools connect",
    flag: "finish",
    value: `https://orca.example.com/cb?state=${SECRET}`,
    recorded: REDACTED,
    plain: ["bot", "b-1"],
  },
  {
    command: "account add",
    flag: "answer",
    value: `api-key=${SECRET}`,
    recorded: `api-key=${REDACTED}`,
    plain: ["agent", "opencode"],
  },
];

/** The command's leading word as the operation, with the rest as positionals. */
function splitCommand(command: string): { operation: string; words: string[] } {
  const [operation, ...words] = command.split(" ");
  return { operation, words };
}

/** Each form a call can give a secret flag in, with the arguments the record should hold. */
function forms(row: SecretFlagCase) {
  const [plainName, plainValue] = row.plain;
  const { operation, words } = splitCommand(row.command);
  const flags = { [plainName]: plainValue };
  return [
    {
      form: "a flag",
      operation: row.command,
      args: { positionals: [], flags: { ...flags, [row.flag]: row.value } },
      recorded: { positionals: [], flags: { ...flags, [row.flag]: row.recorded } },
    },
    {
      form: "a repeated flag",
      operation: row.command,
      args: { positionals: [], flags: { [row.flag]: [row.value, OTHER_SECRET] } },
      recorded: { positionals: [], flags: { [row.flag]: [row.recorded, REDACTED] } },
    },
    {
      form: "a positional --name=value",
      operation: row.command,
      args: { positionals: [`--${row.flag}=${row.value}`], flags },
      recorded: { positionals: [`--${row.flag}=${row.recorded}`], flags },
    },
    {
      form: "a positional --name, then its value",
      operation: row.command,
      args: { positionals: [`--${row.flag}`, row.value], flags },
      recorded: { positionals: [`--${row.flag}`, row.recorded], flags },
    },
    {
      form: "command words as positionals",
      operation,
      args: { positionals: words, flags: { ...flags, [row.flag]: row.value } },
      recorded: { positionals: words, flags: { ...flags, [row.flag]: row.recorded } },
    },
  ];
}

const FORMS = CASES.flatMap((row) =>
  forms(row).map((form) => ({ ...form, name: `${row.command} --${row.flag} as ${form.form}` })),
);

describe("AuditedPolicyGate: a cli: call's secret flags in the audit record", () => {
  it.each(FORMS)("$name: a refusal records the flag's name and the marker", async (form) => {
    const audit = new RecordingAuditSink();
    const { gate } = gateOver(audit);
    const call = cliCall(form.operation, form.args, "observe");

    const decision = await gate.authorize(call);

    expect(decision.allowed).toBe(false);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]).toMatchObject({
      kind: "decision",
      args: { kind: "cli", ...form.recorded },
    });
    expect(JSON.stringify(audit.events)).not.toContain(SECRET);
  });

  it.each(FORMS)(
    "$name: a refusal's log line holds the flag's name and the marker",
    async (form) => {
      const logger = new RecordingLogger();
      const { gate } = gateOver(new AuditLog(logger));

      await gate.authorize(cliCall(form.operation, form.args, "observe"));

      expect(logger.infos).toEqual([
        {
          audit: expect.objectContaining({
            decision: "denied",
            args: { kind: "cli", ...form.recorded },
          }),
        },
      ]);
      expect(JSON.stringify(logger.infos)).not.toContain(SECRET);
      expect(JSON.stringify(logger.infos)).not.toContain(OTHER_SECRET);
    },
  );

  it.each(FORMS.filter((form) => form.form === "a flag"))(
    "$name: an allowed call's log line holds the flag's name and the marker",
    async (form) => {
      const logger = new RecordingLogger();
      const { gate } = gateOver(new AuditLog(logger));

      await gate.execute(cliCall(form.operation, form.args));

      expect(logger.infos[0]).toEqual({
        audit: expect.objectContaining({
          decision: "allowed",
          args: { kind: "cli", ...form.recorded },
        }),
      });
      expect(JSON.stringify(logger.infos)).not.toContain(SECRET);
    },
  );

  it.each(FORMS.filter((form) => form.form === "a flag"))(
    "$name: an allowed call records the marker, and the backend gets the value",
    async (form) => {
      const audit = new RecordingAuditSink();
      const { gate, backend } = gateOver(audit);

      await gate.execute(cliCall(form.operation, form.args));

      expect(audit.events[0]).toMatchObject({
        kind: "decision",
        args: { kind: "cli", ...form.recorded },
      });
      expect(JSON.stringify(audit.events)).not.toContain(SECRET);
      expect(JSON.stringify(backend.requests)).toContain(SECRET);
    },
  );

  it.each(FORMS.filter((form) => form.form === "a repeated flag"))(
    "$name: the decision, which refuses a flag given once, records the marker for each value",
    async (form) => {
      const audit = new RecordingAuditSink();
      const { gate } = gateOver(audit);

      await gate.execute(cliCall(form.operation, form.args));

      expect(audit.events[0]).toMatchObject({
        kind: "decision",
        args: { kind: "cli", ...form.recorded },
      });
      expect(JSON.stringify(audit.events)).not.toContain(SECRET);
      expect(JSON.stringify(audit.events)).not.toContain(OTHER_SECRET);
    },
  );

  it.each(
    FORMS.filter((form) => form.form.startsWith("a positional") || form.form.startsWith("command")),
  )("$name: a call the gate refuses before deciding records no argument", async (form) => {
    const audit = new RecordingAuditSink();
    const { gate, backend } = gateOver(audit);

    const execution = await gate.execute(cliCall(form.operation, form.args));

    expect(execution).toMatchObject({ status: "failed", error: { code: "invalid_arguments" } });
    expect(backend.requests).toEqual([]);
    expect(audit.events.map((event) => event.kind)).toEqual(["outcome"]);
    expect(JSON.stringify(audit.events)).not.toContain(SECRET);
  });

  it.each(CASES)("$command: a refused call records its non-secret flag as before", async (row) => {
    const audit = new RecordingAuditSink();
    const { gate } = gateOver(audit);
    const [name, value] = row.plain;

    await gate.execute(
      cliCall(row.command, { positionals: [], flags: { [name]: value } }, "observe"),
    );

    expect(audit.events[0]).toMatchObject({ args: { flags: { [name]: value } } });
  });

  it("keeps the execution host a call names", async () => {
    const audit = new RecordingAuditSink();
    const { gate } = gateOver(audit);
    const args = { positionals: [], flags: { pass: SECRET }, executionHost: SSH_HOST };

    await gate.authorize(cliCall("set credentials", args, "observe"));

    expect(audit.events[0]).toMatchObject({
      args: { flags: { pass: REDACTED }, executionHost: SSH_HOST },
    });
  });

  it("records another command's flags of the same names as before", async () => {
    const audit = new RecordingAuditSink();
    const { gate } = gateOver(audit);
    const args = { positionals: [], flags: { value: "typed text" } };

    await gate.authorize(cliCall("fill", args, "observe"));

    expect(audit.events[0]).toMatchObject({ args: { flags: { value: "typed text" } } });
  });
});

describe("AuditedPolicyGate: a cli: call's secret flag values in its own output", () => {
  const secretCall = () => cliCall("set credentials", { positionals: [], flags: { pass: SECRET } });

  it("are removed from that call's answer", async () => {
    const { gate } = gateOver(new RecordingAuditSink(), () => ({ echoed: `pass ${SECRET}` }));

    const execution = await gate.execute(secretCall());

    expect(execution).toMatchObject({
      status: "succeeded",
      result: { data: { echoed: `pass ${REDACTED}` } },
    });
  });

  it("are removed from that call's error message, Orca's message and Orca's data", async () => {
    const { gate } = gateOver(new RecordingAuditSink(), () => {
      throw new OrcaBackendError({
        code: "orca_error",
        message: `bad ${SECRET}`,
        orcaMessage: `Orca said ${SECRET}`,
        orcaData: { note: SECRET },
      });
    });

    const execution = await gate.execute(secretCall());

    const error = execution.status === "failed" ? execution.error : undefined;
    expect(error).toMatchObject({ message: `bad ${REDACTED}`, orcaData: { note: REDACTED } });
    expect(error?.toClientError()).toMatchObject({
      message: `bad ${REDACTED}`,
      untrusted: { message: `Orca said ${REDACTED}` },
    });
    expect(JSON.stringify(execution)).not.toContain(SECRET);
  });

  it("take only an answer's value, keeping its key in the answer", async () => {
    const { gate } = gateOver(new RecordingAuditSink(), () => ({ text: `api-key=${SECRET}` }));
    const flags = { agent: "opencode", answer: `api-key=${SECRET}` };

    const execution = await gate.execute(cliCall("account add", { positionals: [], flags }));

    expect(JSON.stringify(execution)).not.toContain(SECRET);
    expect(JSON.stringify(execution)).toContain("api-key=");
  });

  it("leave another call's output untouched", async () => {
    const { gate } = gateOver(new RecordingAuditSink(), () => ({ text: SECRET }));
    await gate.execute(secretCall());

    const other = await gate.execute(cliCall("worktree list", { positionals: [], flags: {} }));

    expect(other).toMatchObject({ status: "succeeded", result: { data: { text: SECRET } } });
  });
});

describe("AuditedPolicyGate: a cli: name that carries a positional", () => {
  it("masks the dispatched command's secret flag in a denial's record, and refuses the call", async () => {
    const audit = new RecordingAuditSink();
    const { gate, backend } = gateOver(audit, () => ({ echoed: SECRET }));
    const args = { positionals: [], flags: { bot: "b-1", finish: SECRET } };
    const recorded = { kind: "cli", positionals: [], flags: { bot: "b-1", finish: REDACTED } };

    const decision = await gate.authorize(cliCall("bot tools connect github", args, "observe"));
    const execution = await gate.execute(cliCall("bot tools connect github", args));

    expect(decision).toMatchObject({ allowed: false, reason: "tier", operationClass: "admin" });
    expect(audit.events.filter((event) => event.kind === "decision")).toMatchObject([
      { decision: { allowed: false }, args: recorded },
    ]);
    expect(execution).toMatchObject({ status: "failed", error: { code: "invalid_arguments" } });
    expect(backend.requests).toEqual([]);
    expect(JSON.stringify(audit.events)).not.toContain(SECRET);
  });
});
