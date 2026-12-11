/**
 * TEST SUPPORT ONLY: input a test types into a terminal stub on the harness, outside the product,
 * to bring the stub to the state a test needs. Runs only inside the harness runner container.
 */
import { onHarness, requireResult } from "./harness-client.js";

/** Longest Orca holds a lone Enter to a fresh terminal agent, with margin. */
const LAUNCH_HOLD_TIMEOUT_MS = 60_000;

/**
 * Submits a prompt to a terminal stub through Orca's agent-prompt path (text and Enter together).
 *
 * @param handle - The stub's terminal handle.
 * @param prompt - The prompt, for example a stub directive.
 * @throws OrcaCliHarnessError when Orca refuses it.
 */
export async function submitPrompt(handle: string, prompt: string): Promise<void> {
  requireResult(
    await onHarness(["terminal", "send", `--terminal=${handle}`, `--text=${prompt}`, "--enter"]),
  );
}

/**
 * Waits out Orca's hold on a fresh terminal agent. Orca holds a lone Enter to a just-started
 * terminal agent until it sees the agent's input box, and refuses it if the box never appears
 * (`launchComposerAdmitsSubmit` in `src/main/runtime/terminal/input/terminal-input-dispatch.ts` at
 * the pinned commit). The stub never draws one, so one Enter to the idle stub waits the hold out;
 * whether Orca then refuses it or the stub takes it as an empty prompt does not matter.
 *
 * @param handle - The stub's terminal handle.
 */
export async function endLaunchHold(handle: string): Promise<void> {
  await onHarness(["terminal", "send", `--terminal=${handle}`, "--enter"], {
    timeoutMs: LAUNCH_HOLD_TIMEOUT_MS,
  });
}
