/**
 * A self-check of the sandbox as built: the bundle test and the image smoke build this file as an
 * extra entry point beside the product's own, run it with Node, and read the one JSON line it
 * prints. It runs a script through the real engine, which starts the built `sandbox-worker.js`
 * and loads the QuickJS WebAssembly file from the installed package, against a host that answers
 * every call with fixed data. It exits 0 only when the script completed with the expected result.
 *
 * Nothing here reaches Orca: the host is a stand-in.
 */
import { SandboxEngine } from "../../sandbox/engine/engine.js";
import type { HostAnswer, SandboxHost } from "../../sandbox/host.js";

/** The script: every host function, console output, and a computed result. */
const SELF_CHECK_SCRIPT = `
const targets = await orca.targets();
const [found, described, ran] = await Promise.all([
  orca.search("worktree"),
  orca.describe("cli:worktree list"),
  orca.run(targets[0].name, "cli:worktree list", { limit: 1 }),
]);
console.log("targets", targets.length);
return { targets: targets.length, found: found.length, described: described.operation, ran: ran.ok };
`;

/** The result the script must return. */
const SELF_CHECK_EXPECTED = { targets: 1, found: 1, described: "cli:worktree list", ran: true };

/** A host with fixed answers. */
const FIXED_HOST: SandboxHost = {
  targets: async () => succeed([{ name: "local" }]),
  search: async () => succeed([{ operation: "cli:worktree list" }]),
  describe: async (request) => succeed({ operation: request.operation }),
  run: async () => succeed({ ok: true }),
};

function succeed(value: unknown): HostAnswer {
  return { status: "succeeded", value };
}

const result = await new SandboxEngine().run(SELF_CHECK_SCRIPT, FIXED_HOST);
const passed =
  result.outcome.status === "completed" &&
  JSON.stringify(result.outcome.result) === JSON.stringify(SELF_CHECK_EXPECTED);
process.stdout.write(
  `${JSON.stringify({
    passed,
    outcome: result.outcome,
    calls: result.calls.map((call) => `${call.function}:${call.status}`),
    output: result.output.lines,
  })}\n`,
);
process.exitCode = passed ? 0 : 1;
