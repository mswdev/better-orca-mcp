import { describe, expect, it } from "vitest";
import { loadEnv } from "../config/env.js";
import { journalSettingsFrom, jsonBytes } from "./journal-types.js";

describe("journalSettingsFrom", () => {
  it("takes every setting from the environment", () => {
    const env = loadEnv({
      variables: {
        ORCA_MCP_EVENTS_MAX_TARGETS: "3",
        ORCA_MCP_EVENTS_PER_TARGET: "50",
        ORCA_MCP_EVENTS_BYTES_PER_TARGET: "65536",
        ORCA_MCP_EVENT_MAX_BYTES: "2048",
        ORCA_MCP_EVENTS_RETRY_MS: "5000",
      },
    });

    expect(journalSettingsFrom(env)).toEqual({
      maxTargets: 3,
      maxEventsPerTarget: 50,
      maxBytesPerTarget: 65_536,
      maxEventBytes: 2048,
      retryIntervalMs: 5000,
    });
  });

  it("never lets one event be larger than a target's whole budget", () => {
    const env = loadEnv({
      variables: {
        ORCA_MCP_EVENTS_BYTES_PER_TARGET: "16384",
        ORCA_MCP_EVENT_MAX_BYTES: "1048576",
      },
    });

    expect(journalSettingsFrom(env).maxEventBytes).toBe(16_384);
  });
});

describe("jsonBytes", () => {
  it("counts UTF-8 bytes of the JSON", () => {
    expect(jsonBytes({ a: "é" })).toBe(Buffer.byteLength('{"a":"é"}'));
  });
});
