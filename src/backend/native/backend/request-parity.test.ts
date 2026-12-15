import { describe, expect, it } from "vitest";
import {
  RPC_BACKEND_SET_PARAMETERS,
  RPC_HOST_KEY_PATTERN,
  RPC_REFUSED_METHODS,
  RPC_REFUSED_PARAMETERS,
  RPC_REFUSED_VALUES,
  RPC_SELECTOR_VALUE_RULES,
} from "../../../catalog/_shared/rpc-backend-handling.js";
import { getRpcCatalog } from "../../../catalog/_shared/rpc-catalog.js";
import { isRefusedIdentityKey } from "../../../catalog/_shared/rpc-parameter-refusals.js";
import { RPC_PARAMETER_REACH } from "../../../catalog/_shared/rpc-parameters/parameter-reach.js";
import {
  RPC_VALUE_SHAPE_RULES,
  type ValueShape,
} from "../../../catalog/_shared/rpc-value-shapes.js";
import { parseOperationAddress } from "../../../catalog/operation.js";
import { createLocalTarget, type LocalTarget, parseTargetName } from "../../../fleet/target.js";
import { joinRefusalSentences } from "../../../policy/engine/argument-check.js";
import { checkRpcCall } from "../../../policy/engine/rpc-check.js";
import type { BackendRequest } from "../../request.js";
import { checkRequest } from "./request-checks.js";

/**
 * The parity of the policy gate's `rpc:` check and the native backend's own check: every call the
 * gate refuses for a parameter rule, the backend refuses too. The calls are built from the rule
 * tables, the reach table's caller rows and the names in the pinned catalog's schemas, so a rule
 * added to the gate's data is tried here without a hand-written case. Each call goes through the
 * real entry points (`checkRpcCall` and `checkRequest`), so a rule the backend's path skips fails.
 */

/** One call that a gate rule refuses: the method, its parameters, and the parameter refused. */
interface Probe {
  readonly method: string;
  readonly params: Record<string, unknown>;
  readonly parameter: string;
}

const TARGET: LocalTarget = { kind: "local", name: parseTargetName("local") };
const rpc = getRpcCatalog();
/** A classified method with no parameter rule of its own, to carry the name-based probes. */
const NEUTRAL_METHOD = "git.diff";
/** A value no rule refuses by itself. */
const PLAIN = "plain-value";
/** A value that names another runtime as an execution host. */
const RUNTIME_HOST = "runtime:env-2";
/** A value of the wrong shape, for each shape. */
const MISSHAPEN: Readonly<Record<ValueShape, string>> = {
  "url-path": "../../user",
  "github-owner": "-owner",
  "github-repository": "..",
};

/** Parameters holding one value at a rules-table path: lists of one item, and maps of one key. */
function paramsAt(path: string, value: unknown): Record<string, unknown> {
  const [head = "", ...rest] = path.split(".");
  const name = head.replaceAll("[]", "").replaceAll("{}", "");
  const inner = rest.length === 0 ? value : paramsAt(rest.join("."), value);
  return { [name]: wrapIn(head.slice(name.length), inner) };
}

/** Wraps a value in the lists (`[]`) and maps (`{}`) a path segment's suffix names. */
function wrapIn(suffix: string, value: unknown): unknown {
  if (suffix === "") {
    return value;
  }
  const wrapped = wrapIn(suffix.slice(2), value);
  return suffix.startsWith("[]") ? [wrapped] : { key: wrapped };
}

/** Every property name in a JSON schema, at any depth. */
function propertyNames(schema: unknown): string[] {
  if (Array.isArray(schema)) {
    return schema.flatMap(propertyNames);
  }
  if (typeof schema !== "object" || schema === null) {
    return [];
  }
  const record = schema as Record<string, unknown>;
  const properties = record.properties;
  const own = typeof properties === "object" && properties !== null ? Object.keys(properties) : [];
  return [...own, ...Object.values(record).flatMap(propertyNames)];
}

/** Every property name the pinned catalog's schemas use, once. */
function catalogNames(): string[] {
  const names = rpc.methods.flatMap((method) =>
    method.params.kind === "schema" ? propertyNames(method.params.jsonSchema) : [],
  );
  return [...new Set(names)].sort();
}

/** A probe at a rule's path, with the value given. */
function atPath(row: { method: string; parameter: string }, value: unknown): Probe {
  return { method: row.method, params: paramsAt(row.parameter, value), parameter: row.parameter };
}

/** A name-based probe on the neutral method: the key at the top level, and nested in a list. */
function byName(name: string, value: unknown): Probe[] {
  const nested = { wrapper: [{ inner: { [name]: value } }] };
  return [
    { method: NEUTRAL_METHOD, params: { [name]: value }, parameter: name },
    { method: NEUTRAL_METHOD, params: nested, parameter: name },
  ];
}

/** Every probe the gate's data yields, less methods the gate and backend refuse whole. */
function probes(): Probe[] {
  const names = catalogNames();
  return [
    ...RPC_REFUSED_PARAMETERS.map((row) => atPath(row, PLAIN)),
    ...RPC_PARAMETER_REACH.filter((row) => row.kind === "caller" || row.callerOnly === true).map(
      (row) => atPath(row, PLAIN),
    ),
    ...RPC_BACKEND_SET_PARAMETERS.filter((row) => row.refusedFromCaller).map((row) =>
      atPath(row, PLAIN),
    ),
    ...RPC_SELECTOR_VALUE_RULES.filter((rule) => rule.values !== "none").map((rule) =>
      atPath(rule, rule.values === "every-value" ? PLAIN : RUNTIME_HOST),
    ),
    ...RPC_REFUSED_VALUES.map((rule) => atPath(rule, rule.values[0])),
    ...RPC_VALUE_SHAPE_RULES.map((rule) => atPath(rule, MISSHAPEN[rule.shape])),
    ...names.filter(isRefusedIdentityKey).flatMap((name) => byName(name, PLAIN)),
    ...names
      .filter((name) => RPC_HOST_KEY_PATTERN.test(name))
      .flatMap((name) => byName(name, { deeper: [RUNTIME_HOST] })),
  ].filter((probe) => !Object.hasOwn(RPC_REFUSED_METHODS, probe.method));
}

/** The gate's refusal detail for one probe, or undefined when the gate lets it through. */
function gateDetail(probe: Probe): string | undefined {
  const check = checkRpcCall(
    {
      mode: "stdio",
      target: createLocalTarget(),
      operation: parseOperationAddress(`rpc:${probe.method}`),
      tool: "orca_run_write",
      args: { kind: "rpc", params: probe.params },
      isClassified: true,
    },
    joinRefusalSentences,
  );
  return check.refusal?.detail;
}

/** The backend's request for one probe. */
function backendRequest(probe: Probe): BackendRequest {
  return {
    target: TARGET,
    operation: { surface: "rpc", name: probe.method },
    args: { kind: "rpc", params: probe.params },
  };
}

describe("the native backend's check refuses what the gate refuses by its parameter rules", () => {
  const all = probes();

  it("tries every rule table, the caller rows and the catalog's identity and host names", () => {
    expect(all.length).toBeGreaterThan(RPC_REFUSED_PARAMETERS.length);
    expect(all.some((probe) => isRefusedIdentityKey(probe.parameter))).toBe(true);
    expect(all.some((probe) => RPC_HOST_KEY_PATTERN.test(probe.parameter))).toBe(true);
  });

  it.each(all.map((probe) => [`${probe.method} ${probe.parameter}`, probe] as const))(
    "%s",
    (_name, probe) => {
      const detail = gateDetail(probe);

      expect(detail).toContain(`\`${probe.parameter}\` is refused`);
      expect(() => checkRequest(backendRequest(probe))).toThrow(
        expect.objectContaining({
          code: "invalid_arguments",
          message: expect.stringMatching(/is refused by this server for/),
        }),
      );
    },
  );

  it("refuses a `runtime:` host nested under a host key, as the audit found the backend did not", () => {
    const probe = {
      method: NEUTRAL_METHOD,
      params: { executionHost: { targetId: RUNTIME_HOST } },
      parameter: "executionHost",
    };

    expect(gateDetail(probe)).toContain("`executionHost` is refused");
    expect(() => checkRequest(backendRequest(probe))).toThrow(/`executionHost` is refused/);
  });
});
