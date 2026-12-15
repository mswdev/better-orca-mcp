import type { DestinationStream } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import {
  createLogger,
  type DestinationFactory,
  formatFatalLine,
  redactLogLine,
} from "./logging.js";
import { clearSecretValues, REDACTED, registerSecretValues } from "./redaction.js";

const FAKE_LINK = "orca://pair?code=fake-pairing-code-for-tests";
const FAKE_TOKEN = "fake-registered-token-value";

/** A destination factory that records the file descriptor it was asked for and every line written. */
function capturingDestination() {
  const openedFds: number[] = [];
  const lines: string[] = [];
  const open: DestinationFactory = (fd) => {
    openedFds.push(fd);
    const stream: DestinationStream = { write: (line: string) => lines.push(line) };
    return stream;
  };
  return { open, openedFds, lines };
}

describe("createLogger", () => {
  it("opens its destination on stderr, keeping stdout free for the stdio transport", () => {
    const { open, openedFds } = capturingDestination();

    createLogger("info", open);

    expect(openedFds).toEqual([process.stderr.fd]);
  });

  it("writes structured lines at or above the configured level to that destination", () => {
    const { open, lines } = capturingDestination();
    const logger = createLogger("warn", open);

    logger.info("routine detail");
    logger.warn("target unreachable");

    expect(lines.map((line) => JSON.parse(line).msg)).toEqual(["target unreachable"]);
  });
});

describe("createLogger redaction", () => {
  afterEach(() => {
    clearSecretValues();
  });

  it("redacts a pairing link inside the message", () => {
    const { open, lines } = capturingDestination();

    createLogger("info", open).info(`paired with ${FAKE_LINK}`);

    expect(JSON.parse(lines[0] ?? "").msg).toBe(`paired with ${REDACTED}`);
  });

  it("redacts a credential key nested in a logged object", () => {
    const { open, lines } = capturingDestination();

    createLogger("info", open).info({ environment: { deviceToken: "fake-device" } }, "saved");

    expect(JSON.parse(lines[0] ?? "").environment).toEqual({ deviceToken: REDACTED });
  });

  it("redacts a secret carried in a child logger's bindings", () => {
    const { open, lines } = capturingDestination();
    registerSecretValues([FAKE_TOKEN]);

    createLogger("info", open).child({ caller: FAKE_TOKEN }).warn("refused");

    expect(lines[0]).not.toContain(FAKE_TOKEN);
    expect(JSON.parse(lines[0] ?? "").caller).toBe(REDACTED);
  });

  it("redacts the message and stack of a logged error", () => {
    const { open, lines } = capturingDestination();

    createLogger("info", open).error(new Error(`spawn failed: --pairing-code ${FAKE_TOKEN}`));

    expect(lines[0]).not.toContain(FAKE_TOKEN);
  });
});

describe("redactLogLine", () => {
  it("keeps a JSON line one JSON object followed by a newline", () => {
    const line = redactLogLine('{"msg":"ok","token":"fake"}\n');

    expect(line).toBe(`{"msg":"ok","token":"${REDACTED}"}\n`);
  });

  it("redacts a line that is not JSON as plain text", () => {
    expect(redactLogLine(`not json ${FAKE_LINK}\n`)).toBe(`not json ${REDACTED}\n`);
  });
});

describe("formatFatalLine", () => {
  it("writes an error's message after Fatal:, on one line of its own", () => {
    const error = new Error("ORCA_MCP_TIER is empty: set it or remove the line");

    const line = formatFatalLine(error);

    expect(line).toBe("Fatal: ORCA_MCP_TIER is empty: set it or remove the line\n");
  });

  it("writes anything else that was thrown as text", () => {
    expect(formatFatalLine("the data directory is locked")).toBe(
      "Fatal: the data directory is locked\n",
    );
  });

  it("redacts a pairing link in the message", () => {
    const line = formatFatalLine(new Error(`could not pair with ${FAKE_LINK}`));

    expect(line).not.toContain("fake-pairing-code-for-tests");
    expect(line).toContain(REDACTED);
  });
});
