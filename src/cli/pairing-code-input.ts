/** The longest pairing code accepted. Orca's `orca://pair?code=…` links are well under this. */
export const MAX_PAIRING_CODE_BYTES = 16 * 1024;

/** Whitespace or a control character, which a pairing code never holds. */
const UNSAFE_CHARACTER = /[\s\p{Cc}]/u;

/** Where the pairing code is read from: standard input, piped. */
export interface PairingCodeSource extends AsyncIterable<Buffer | string> {
  /** True when standard input is a terminal, where typing the code would echo it. */
  readonly isTTY?: boolean;
}

/** Why a pairing code was refused. The message never contains the code. */
export class PairingCodeInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairingCodeInputError";
  }
}

/**
 * Reads a pairing code from standard input. The code is never echoed, printed or logged; only a
 * pipe or a redirected file is accepted, because a terminal would echo it as it is typed.
 *
 * @param source - Standard input.
 * @returns The code, with surrounding whitespace removed.
 * @throws PairingCodeInputError when input is a terminal, empty, too long, or not one token.
 * @example printf '%s' "$CODE_FROM_A_FILE" | better-orca-mcp pair add --name build-server
 */
export async function readPairingCode(source: PairingCodeSource): Promise<string> {
  if (source.isTTY === true) {
    throw new PairingCodeInputError(
      "Pipe the pairing code on standard input, for example from a file; typing it would echo it.",
    );
  }
  const code = (await readAll(source)).trim();
  if (code === "") {
    throw new PairingCodeInputError("No pairing code was given on standard input.");
  }
  if (UNSAFE_CHARACTER.test(code)) {
    throw new PairingCodeInputError("The pairing code must be a single line with no spaces.");
  }
  return code;
}

/** Reads the whole input as UTF-8, refusing more than {@link MAX_PAIRING_CODE_BYTES}. */
async function readAll(source: PairingCodeSource): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    size += bytes.length;
    if (size > MAX_PAIRING_CODE_BYTES) {
      throw new PairingCodeInputError("The pairing code on standard input is too long.");
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}
