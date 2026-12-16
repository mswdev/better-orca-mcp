import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What one run of the stand-in does. */
export type StandInBehaviour =
  /** Prints a success envelope after a while, then exits 0. */
  | "answer"
  /** Prints a failure envelope after a while, then exits 1. */
  | "fail"
  /** Never exits by itself; SIGTERM ends it. */
  | "hold";

/**
 * The stand-in's script. Each run lists itself in `live/` while it runs, notes how many runs it
 * found listed there when it started (in `peaks/`), and notes its name and start time (in
 * `started/`). It leaves `live/` before it exits, also on SIGTERM.
 */
const SCRIPT = `
const fs = require('node:fs');
const path = require('node:path');
const [behaviour, delay, name] = process.argv.slice(2);
const root = __dirname;
const own = path.join(root, 'live', String(process.pid));
fs.writeFileSync(own, name);
const found = fs.readdirSync(path.join(root, 'live')).length;
fs.writeFileSync(path.join(root, 'peaks', String(process.pid)), String(found));
fs.writeFileSync(path.join(root, 'started', name), String(Date.now()));
function leave(code) { try { fs.unlinkSync(own); } catch {} process.exit(code); }
process.on('SIGTERM', () => leave(143));
if (behaviour === 'hold') { setInterval(() => {}, 1000); }
else setTimeout(() => {
  const ok = behaviour === 'answer';
  process.stdout.write(JSON.stringify(ok ? { ok: true, result: { name } } : { ok: false, error: { code: 'runtime_error', message: 'stand-in failure' } }));
  leave(ok ? 0 : 1);
}, Number(delay));
`;

/**
 * A stand-in for the Orca CLI that counts the runs alive at once: a Node script in a directory
 * of its own. Run it as `process.execPath` with {@link StandInCli.argsFor}.
 */
export class StandInCli {
  /** The directory holding the script and its notes. */
  readonly directory = mkdtempSync(join(tmpdir(), "stand-in-cli-"));

  constructor() {
    for (const notes of ["live", "peaks", "started"]) {
      mkdirSync(join(this.directory, notes));
    }
    writeFileSync(join(this.directory, "stand-in.cjs"), SCRIPT);
  }

  /**
   * The arguments for one run.
   *
   * @param behaviour - What the run does.
   * @param name - Its name, unique within a test.
   * @param delayMs - How long an answering or failing run takes.
   * @returns The argument list after the program.
   */
  argsFor(behaviour: StandInBehaviour, name: string, delayMs = 0): string[] {
    return [join(this.directory, "stand-in.cjs"), behaviour, String(delayMs), name];
  }

  /** The most runs any run found alive at its start, itself included. */
  peak(): number {
    const peaksDirectory = join(this.directory, "peaks");
    const counts = readdirSync(peaksDirectory).map((file) =>
      Number(readFileSync(join(peaksDirectory, file), "utf8")),
    );
    return Math.max(0, ...counts);
  }

  /** The names of the runs that started, earliest first. */
  startedNames(): string[] {
    const startedDirectory = join(this.directory, "started");
    return readdirSync(startedDirectory)
      .map((name) => ({ name, at: Number(readFileSync(join(startedDirectory, name), "utf8")) }))
      .sort((first, second) => first.at - second.at)
      .map((run) => run.name);
  }

  /** Whether a run of this name has started. */
  hasStarted(name: string): boolean {
    return readdirSync(join(this.directory, "started")).includes(name);
  }

  /** Removes the directory. */
  remove(): void {
    rmSync(this.directory, { recursive: true, force: true });
  }
}
