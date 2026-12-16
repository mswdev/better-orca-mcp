import { describe, expect, it, vi } from "vitest";
import { MIN_PROCESS_SLOTS } from "../backend/_shared/concurrency-limiter.js";
import { type EnvSources, loadEnv, loadOperatorEnv } from "./env.js";
import { NEVER_EMPTY_SETTINGS } from "./env-schema.js";

const BEARER_TOKEN = "b".repeat(32);
const OPERATOR_PASSWORD = "correct-horse-battery";
const PUBLIC_URL = "https://orca.example.com";

/** Loads configuration from the given variables only, with no secret files. */
function load(variables: Record<string, string | undefined>, readFile?: EnvSources["readFile"]) {
  return loadEnv({ variables, readFile });
}

/** A secret-file reader serving a fixed set of files. */
function fakeFiles(files: Record<string, string>): EnvSources["readFile"] {
  return (path) => {
    const content = files[path];
    if (content === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return content;
  };
}

describe("loadEnv defaults", () => {
  it("applies every default for an empty environment", () => {
    const env = load({});

    expect(env).toMatchObject({
      MCP_TRANSPORT: "stdio",
      MCP_HTTP_HOST: "127.0.0.1",
      MCP_HTTP_PORT: 3000,
      LOG_LEVEL: "info",
      MCP_HTTP_ALLOW_UNAUTHENTICATED: false,
      MCP_OAUTH_ENABLED: false,
      MCP_OAUTH_DYNAMIC_REGISTRATION: false,
      ORCA_MCP_TIER: "full",
      ORCA_MCP_EXECUTE: true,
      ORCA_MCP_TARGET_TIMEOUT_MS: 15_000,
      ORCA_MCP_CALL_TIMEOUT_MS: 30_000,
      ORCA_MCP_CLI_CONCURRENCY: 4,
      ORCA_MCP_CLI_PROCESSES: 8,
      ORCA_MCP_OUTPUT_LIMIT_BYTES: 65_536,
      ORCA_MCP_EVENTS_MAX_TARGETS: 32,
      ORCA_MCP_EVENTS_PER_TARGET: 1000,
      ORCA_MCP_EVENTS_BYTES_PER_TARGET: 1_048_576,
      ORCA_MCP_EVENT_MAX_BYTES: 16_384,
      ORCA_MCP_EVENTS_RETRY_MS: 60_000,
    });
  });

  it("leaves optional values unset", () => {
    const env = load({});

    expect(env.MCP_HTTP_ALLOWED_HOSTS).toBeUndefined();
    expect(env.MCP_PUBLIC_URL).toBeUndefined();
    expect(env.MCP_HTTP_BEARER_TOKEN).toBeUndefined();
    expect(env.MCP_OAUTH_OPERATOR_PASSWORD).toBeUndefined();
    expect(env.MCP_OAUTH_REDIRECT_URIS).toBeUndefined();
    expect(env.ORCA_MCP_TARGETS).toBeUndefined();
    expect(env.ORCA_MCP_DENY).toBeUndefined();
    expect(env.ORCA_CLI_PATH).toBeUndefined();
    expect(env.ORCA_MCP_DATA_DIR).toBeUndefined();
    expect(env.ORCA_USER_DATA_PATH).toBeUndefined();
  });

  it("treats an empty value as unset where unset is the narrower choice", () => {
    const env = load({
      MCP_TRANSPORT: "",
      MCP_HTTP_HOST: "",
      MCP_HTTP_PORT: "",
      MCP_PUBLIC_URL: "",
      LOG_LEVEL: "",
      MCP_HTTP_ALLOW_UNAUTHENTICATED: "",
      MCP_OAUTH_OPERATOR_PASSWORD: "",
      MCP_OAUTH_OPERATOR_PASSWORD_FILE: "",
      MCP_OAUTH_DYNAMIC_REGISTRATION: "",
      MCP_OAUTH_REDIRECT_URIS: "",
      ORCA_CLI_PATH: "",
      ORCA_MCP_CALL_TIMEOUT_MS: "",
    });

    expect(env).toMatchObject({
      MCP_TRANSPORT: "stdio",
      MCP_HTTP_HOST: "127.0.0.1",
      MCP_HTTP_PORT: 3000,
      MCP_HTTP_ALLOW_UNAUTHENTICATED: false,
      MCP_OAUTH_DYNAMIC_REGISTRATION: false,
    });
    expect(env.MCP_OAUTH_OPERATOR_PASSWORD).toBeUndefined();
    expect(env.MCP_OAUTH_REDIRECT_URIS).toBeUndefined();
  });

  it("adds no redirect URI for a list of separators, which only adds to the defaults", () => {
    expect(load({ MCP_OAUTH_REDIRECT_URIS: " , " }).MCP_OAUTH_REDIRECT_URIS).toBeUndefined();
  });

  it("reads process.env when no variables are given", () => {
    vi.stubEnv("MCP_HTTP_PORT", "4321");

    const env = loadEnv();

    vi.unstubAllEnvs();
    expect(env.MCP_HTTP_PORT).toBe(4321);
  });
});

describe("loadEnv empty values that would widen access", () => {
  it.each([...NEVER_EMPTY_SETTINGS])("refuses %s= instead of using its default", (setting) => {
    expect(() => load({ [setting]: "" })).toThrow(`${setting} is empty: set it or remove the line`);
  });

  it.each([...NEVER_EMPTY_SETTINGS])(
    'refuses %s=" ", a blank value, by its own rule',
    (setting) => {
      expect(() => load({ [setting]: " " })).toThrow(new RegExp(`${setting} `));
    },
  );

  it("refuses an empty tier, which would otherwise mean full", () => {
    expect(() => load({ ORCA_MCP_TIER: "" })).toThrow(/ORCA_MCP_TIER is empty/);
  });

  it("names every empty setting and every invalid one in one error", () => {
    const variables = { ORCA_MCP_TARGETS: "", ORCA_MCP_DENY: "", ORCA_MCP_EXECUTE: "yes" };

    expect(() => load(variables)).toThrow(
      /ORCA_MCP_TARGETS is empty.*ORCA_MCP_DENY is empty.*ORCA_MCP_EXECUTE must be true or false/,
    );
  });

  it.each([
    ["ORCA_MCP_TARGETS", ","],
    ["ORCA_MCP_DENY", " , "],
    ["MCP_HTTP_ALLOWED_HOSTS", "  "],
    ["MCP_OAUTH_CLIENT_METADATA_HOSTS", ",,"],
  ])("refuses %s=%j, a list with no entries", (setting, value) => {
    expect(() => load({ [setting]: value })).toThrow(
      `${setting} holds no entries: set it or remove the line`,
    );
  });

  it("keeps the narrower list when one is set", () => {
    const env = load({ MCP_OAUTH_CLIENT_METADATA_HOSTS: "claude.ai" });

    expect(env.MCP_OAUTH_CLIENT_METADATA_HOSTS).toEqual(["claude.ai"]);
  });
});

describe("loadEnv field parsing", () => {
  it("parses booleans, numbers, tiers and lists", () => {
    const env = load({
      ORCA_MCP_EXECUTE: "false",
      MCP_HTTP_PORT: "8080",
      ORCA_MCP_TIER: "full-confirm",
      ORCA_MCP_TARGETS: " build-server, ,laptop ",
      ORCA_MCP_DENY: "cli:computer *,rpc:accounts.*",
      MCP_HTTP_ALLOWED_HOSTS: "orca.example.com",
    });

    expect(env.ORCA_MCP_EXECUTE).toBe(false);
    expect(env.MCP_HTTP_PORT).toBe(8080);
    expect(env.ORCA_MCP_TIER).toBe("full-confirm");
    expect(env.ORCA_MCP_TARGETS).toEqual(["build-server", "laptop"]);
    expect(env.ORCA_MCP_DENY).toEqual(["cli:computer *", "rpc:accounts.*"]);
    expect(env.MCP_HTTP_ALLOWED_HOSTS).toEqual(["orca.example.com"]);
  });

  it("allows as few CLI processes as the backend's process slots need, and no fewer", () => {
    const fewest = String(MIN_PROCESS_SLOTS);

    expect(load({ ORCA_MCP_CLI_PROCESSES: fewest }).ORCA_MCP_CLI_PROCESSES).toBe(MIN_PROCESS_SLOTS);
    expect(() => load({ ORCA_MCP_CLI_PROCESSES: String(MIN_PROCESS_SLOTS - 1) })).toThrow(
      /ORCA_MCP_CLI_PROCESSES must be at least/,
    );
  });

  it.each([
    ["MCP_TRANSPORT", "websocket"],
    ["ORCA_MCP_TIER", "admin"],
    ["ORCA_MCP_EXECUTE", "yes"],
    ["MCP_HTTP_PORT", "70000"],
    ["ORCA_MCP_CLI_CONCURRENCY", "0"],
    ["ORCA_MCP_CLI_PROCESSES", "2"],
    ["ORCA_MCP_CLI_PROCESSES", "257"],
    ["ORCA_MCP_CALL_TIMEOUT_MS", "1.5"],
    ["LOG_LEVEL", "verbose"],
    ["MCP_PUBLIC_URL", "orca.example.com"],
    ["MCP_PUBLIC_URL", "ftp://orca.example.com"],
    ["ORCA_MCP_DATA_DIR", "relative/data"],
    ["ORCA_CLI_PATH", "orca"],
    ["MCP_OAUTH_REDIRECT_URIS", "https://client.example.com/callback,not a url"],
    ["MCP_HTTP_TRUSTED_PROXIES", "0.0.0.0/1,128.0.0.0/1"],
    ["MCP_HTTP_TRUSTED_PROXIES", "::/1,8000::/1"],
    ["MCP_HTTP_TRUSTED_PROXIES", "::/16"],
  ])("rejects %s=%s", (variable, value) => {
    expect(() => load({ [variable]: value })).toThrow(new RegExp(variable));
  });

  it("accepts extra OAuth redirect URIs", () => {
    const env = load({ MCP_OAUTH_REDIRECT_URIS: "https://client.example.com/callback" });

    expect(env.MCP_OAUTH_REDIRECT_URIS).toEqual(["https://client.example.com/callback"]);
  });

  it("lists every invalid variable in one error", () => {
    expect(() => load({ MCP_TRANSPORT: "x", ORCA_MCP_TIER: "y" })).toThrow(
      /MCP_TRANSPORT.*ORCA_MCP_TIER/,
    );
  });
});

describe("loadEnv Orca data path", () => {
  const http = { MCP_TRANSPORT: "http", MCP_HTTP_BEARER_TOKEN: BEARER_TOKEN };

  it("defaults ORCA_USER_DATA_PATH to <data directory>/orca over HTTP", () => {
    const env = load({ ...http, ORCA_MCP_DATA_DIR: "/data" });

    expect(env.ORCA_USER_DATA_PATH).toBe("/data/orca");
  });

  it("leaves ORCA_USER_DATA_PATH unset over stdio, so the CLI finds this machine's Orca", () => {
    const env = load({ MCP_TRANSPORT: "stdio", ORCA_MCP_DATA_DIR: "/data" });

    expect(env.ORCA_USER_DATA_PATH).toBeUndefined();
  });

  it("leaves ORCA_USER_DATA_PATH unset over HTTP without a data directory", () => {
    const env = load(http);

    expect(env.ORCA_USER_DATA_PATH).toBeUndefined();
  });

  it.each([
    ["stdio", {}],
    ["HTTP", http],
  ])("keeps an explicit ORCA_USER_DATA_PATH over %s", (_mode, transport) => {
    const env = load({
      ...transport,
      ORCA_MCP_DATA_DIR: "/data",
      ORCA_USER_DATA_PATH: "/srv/orca",
    });

    expect(env.ORCA_USER_DATA_PATH).toBe("/srv/orca");
  });
});

describe("loadEnv secrets", () => {
  it("reads the bearer token from MCP_HTTP_BEARER_TOKEN_FILE, dropping one trailing newline", () => {
    const readFile = fakeFiles({ "/run/secrets/token": `${BEARER_TOKEN}\n` });

    const env = load({ MCP_HTTP_BEARER_TOKEN_FILE: "/run/secrets/token" }, readFile);

    expect(env.MCP_HTTP_BEARER_TOKEN).toBe(BEARER_TOKEN);
    expect(env).not.toHaveProperty("MCP_HTTP_BEARER_TOKEN_FILE");
  });

  it("reads the operator password from MCP_OAUTH_OPERATOR_PASSWORD_FILE", () => {
    const readFile = fakeFiles({ "/run/secrets/password": OPERATOR_PASSWORD });

    const env = load({ MCP_OAUTH_OPERATOR_PASSWORD_FILE: "/run/secrets/password" }, readFile);

    expect(env.MCP_OAUTH_OPERATOR_PASSWORD).toBe(OPERATOR_PASSWORD);
  });

  it.each([
    ["MCP_HTTP_BEARER_TOKEN", BEARER_TOKEN],
    ["MCP_OAUTH_OPERATOR_PASSWORD", OPERATOR_PASSWORD],
  ])("refuses %s together with its _FILE form", (variable, value) => {
    const readFile = fakeFiles({ "/run/secrets/x": value });

    expect(() =>
      load({ [variable]: value, [`${variable}_FILE`]: "/run/secrets/x" }, readFile),
    ).toThrow(
      new RegExp(`${variable} and ${variable}_FILE are both set: set one of them, not both`),
    );
  });

  it("refuses a bearer token shorter than 32 characters without echoing it", () => {
    const error = captureError(() => load({ MCP_HTTP_BEARER_TOKEN: "short-token" }));

    expect(error.message).toMatch(/MCP_HTTP_BEARER_TOKEN must be at least 32 characters/);
    expect(error.message).not.toContain("short-token");
  });

  it("refuses an operator password shorter than 12 characters", () => {
    expect(() => load({ MCP_OAUTH_OPERATOR_PASSWORD: "short" })).toThrow(
      /MCP_OAUTH_OPERATOR_PASSWORD must be at least 12 characters/,
    );
  });

  it("names the variable, not the path or contents, when a secret file cannot be read", () => {
    const error = captureError(() =>
      load({ MCP_HTTP_BEARER_TOKEN_FILE: "/run/secrets/missing" }, fakeFiles({})),
    );

    expect(error.message).toBe(
      "MCP_HTTP_BEARER_TOKEN_FILE names a secret file that could not be read",
    );
  });
});

describe("loadEnv HTTP authentication", () => {
  it("refuses http without any authentication", () => {
    expect(() => load({ MCP_TRANSPORT: "http" })).toThrow(/MCP_TRANSPORT is http, which requires/);
  });

  it("accepts http with a bearer token", () => {
    const env = load({ MCP_TRANSPORT: "http", MCP_HTTP_BEARER_TOKEN: BEARER_TOKEN });

    expect(env.MCP_HTTP_BEARER_TOKEN).toBe(BEARER_TOKEN);
  });

  it("accepts http with OAuth", () => {
    const env = load({
      MCP_TRANSPORT: "http",
      MCP_OAUTH_ENABLED: "true",
      MCP_PUBLIC_URL: PUBLIC_URL,
      MCP_OAUTH_OPERATOR_PASSWORD: OPERATOR_PASSWORD,
      ORCA_MCP_DATA_DIR: "/data",
    });

    expect(env.MCP_OAUTH_ENABLED).toBe(true);
  });

  it("accepts http with an explicit unauthenticated opt-in", () => {
    const env = load({ MCP_TRANSPORT: "http", MCP_HTTP_ALLOW_UNAUTHENTICATED: "true" });

    expect(env.MCP_HTTP_ALLOW_UNAUTHENTICATED).toBe(true);
  });
});

describe("loadEnv OAuth", () => {
  it("requires the public URL, the operator password and a data directory", () => {
    const error = captureError(() => load({ MCP_OAUTH_ENABLED: "true" }));

    expect(error.message).toMatch(/MCP_PUBLIC_URL is required when MCP_OAUTH_ENABLED=true/);
    expect(error.message).toMatch(/MCP_OAUTH_OPERATOR_PASSWORD is required/);
    expect(error.message).toMatch(/ORCA_MCP_DATA_DIR is required/);
  });

  it.each([
    ["a path", "https://orca.example.com/orca", /no path, query, fragment or user name/],
    ["a query", "https://orca.example.com/?x=1", /no path, query, fragment or user name/],
    ["a fragment", "https://orca.example.com/#top", /no path, query, fragment or user name/],
    ["a user name", "https://operator@orca.example.com", /no path, query, fragment or user name/],
    ["a password", "https://:secret-value@orca.example.com", /no path, query, fragment/],
    ["http on a public host", "http://orca.example.com", /must use https:/],
    ["http on a private address", "http://192.0.2.10:3000", /must use https:/],
  ])("refuses a public URL with %s when OAuth is on", (_case, publicUrl, message) => {
    const error = captureError(() =>
      load({
        MCP_OAUTH_ENABLED: "true",
        MCP_PUBLIC_URL: publicUrl,
        MCP_OAUTH_OPERATOR_PASSWORD: OPERATOR_PASSWORD,
        ORCA_MCP_DATA_DIR: "/data",
      }),
    );

    expect(error.message).toMatch(/MCP_PUBLIC_URL must .* when OAuth is on/);
    expect(error.message).toMatch(message);
    expect(error.message).not.toContain("secret-value");
  });

  it.each([
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://[::1]:3000",
    "https://orca.example.com/",
  ])("accepts the public URL %s when OAuth is on", (publicUrl) => {
    const env = load({
      MCP_OAUTH_ENABLED: "true",
      MCP_PUBLIC_URL: publicUrl,
      MCP_OAUTH_OPERATOR_PASSWORD: OPERATOR_PASSWORD,
      ORCA_MCP_DATA_DIR: "/data",
    });

    expect(env.MCP_PUBLIC_URL).toBe(publicUrl);
  });

  it("keeps accepting a public URL with a path while OAuth is off", () => {
    const env = load({ MCP_PUBLIC_URL: "http://orca.example.com/orca" });

    expect(env.MCP_PUBLIC_URL).toBe("http://orca.example.com/orca");
  });

  it("fetches client metadata documents from Claude and ChatGPT by default", () => {
    const env = load({});

    expect(env.MCP_OAUTH_CLIENT_METADATA_HOSTS).toEqual(["claude.ai", "chatgpt.com"]);
  });

  it("reads the client metadata hosts, lowercased", () => {
    const env = load({ MCP_OAUTH_CLIENT_METADATA_HOSTS: "Claude.AI, client.example.com" });

    expect(env.MCP_OAUTH_CLIENT_METADATA_HOSTS).toEqual(["claude.ai", "client.example.com"]);
  });

  it.each([
    "*.example.com",
    "https://client.example.com",
    "client.example.com:443",
    "client.example.com/oauth",
    "192.0.2.10",
    "localhost",
    "app.localhost",
    "[::1]",
  ])("refuses the client metadata host %s without repeating it", (entry) => {
    const error = captureError(() => load({ MCP_OAUTH_CLIENT_METADATA_HOSTS: entry }));

    expect(error.message).toMatch(/MCP_OAUTH_CLIENT_METADATA_HOSTS must hold only DNS host names/);
    expect(error.message).not.toContain(entry);
  });

  it("accepts OAuth with everything it needs and opt-in dynamic registration", () => {
    const env = load({
      MCP_OAUTH_ENABLED: "true",
      MCP_OAUTH_DYNAMIC_REGISTRATION: "true",
      MCP_PUBLIC_URL: PUBLIC_URL,
      MCP_OAUTH_OPERATOR_PASSWORD: OPERATOR_PASSWORD,
      ORCA_MCP_DATA_DIR: "/data",
    });

    expect(env.MCP_OAUTH_DYNAMIC_REGISTRATION).toBe(true);
    expect(env.MCP_PUBLIC_URL).toBe(PUBLIC_URL);
  });
});

/** Runs `action` and returns what it threw. */
function captureError(action: () => unknown): Error {
  try {
    action();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected an error");
}

describe("loadOperatorEnv", () => {
  it("accepts the image's HTTP defaults with no token, which the server refuses", () => {
    const variables = {
      MCP_TRANSPORT: "http",
      ORCA_MCP_DATA_DIR: "/path/to/data",
      ORCA_CLI_PATH: "/path/to/orca-ide",
    };

    const env = loadOperatorEnv(variables);

    expect(() => load(variables)).toThrow(/MCP_TRANSPORT is http, which requires/);
    expect(env).toEqual({
      MCP_TRANSPORT: "http",
      ORCA_CLI_PATH: "/path/to/orca-ide",
      ORCA_MCP_DATA_DIR: "/path/to/data",
      ORCA_USER_DATA_PATH: "/path/to/data/orca",
      ORCA_MCP_CALL_TIMEOUT_MS: 30_000,
      ORCA_MCP_CLI_CONCURRENCY: 4,
      ORCA_MCP_CLI_PROCESSES: 8,
      ORCA_MCP_OUTPUT_LIMIT_BYTES: 65_536,
      ORCA_MCP_TARGET_TIMEOUT_MS: 15_000,
    });
  });

  it("ignores secrets and settings it does not use, even invalid ones", () => {
    const env = loadOperatorEnv({
      MCP_HTTP_BEARER_TOKEN_FILE: "/path/to/missing-token",
      MCP_OAUTH_ENABLED: "true",
      MCP_HTTP_PORT: "not-a-port",
    });

    expect(env).not.toHaveProperty("MCP_HTTP_BEARER_TOKEN");
    expect(env.MCP_TRANSPORT).toBe("stdio");
    expect(env.ORCA_USER_DATA_PATH).toBeUndefined();
  });

  it("refuses an empty value of a setting it reads that would widen what it reaches", () => {
    expect(() => loadOperatorEnv({ ORCA_USER_DATA_PATH: "" })).toThrow(
      "ORCA_USER_DATA_PATH is empty: set it or remove the line",
    );
  });

  it("ignores an empty value of a setting it does not read", () => {
    const env = loadOperatorEnv({ ORCA_MCP_TIER: "", ORCA_MCP_TARGETS: "" });

    expect(env.MCP_TRANSPORT).toBe("stdio");
  });

  it("leaves ORCA_USER_DATA_PATH unset over stdio, as the server does", () => {
    const env = loadOperatorEnv({ ORCA_MCP_DATA_DIR: "/path/to/data" });

    expect(env.ORCA_USER_DATA_PATH).toBeUndefined();
  });

  it.each(["stdio", "http"])(
    "keeps an explicit ORCA_USER_DATA_PATH with MCP_TRANSPORT=%s",
    (transport) => {
      const env = loadOperatorEnv({
        MCP_TRANSPORT: transport,
        ORCA_MCP_DATA_DIR: "/path/to/data",
        ORCA_USER_DATA_PATH: "/path/to/orca",
      });

      expect(env.ORCA_USER_DATA_PATH).toBe("/path/to/orca");
    },
  );

  it("refuses an invalid value it reads, naming every one", () => {
    const variables = { ORCA_CLI_PATH: "relative/orca", ORCA_MCP_CLI_CONCURRENCY: "0" };

    expect(() => loadOperatorEnv(variables)).toThrow(
      /ORCA_CLI_PATH must be an absolute path; ORCA_MCP_CLI_CONCURRENCY must be at least 1/,
    );
  });

  it("reads process.env when no variables are given", () => {
    vi.stubEnv("ORCA_MCP_DATA_DIR", "/path/to/data");

    const env = loadOperatorEnv();

    vi.unstubAllEnvs();
    expect(env.ORCA_MCP_DATA_DIR).toBe("/path/to/data");
  });
});
