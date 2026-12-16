/**
 * What `ORCA_MCP_CLI_PROCESSES` allows each kind of work: the backend's process slots
 * (`ProcessSlots`) and every fan-out over targets read it from here, so the two never disagree.
 */

/** Slots of the server's Orca CLI processes that only the listing of the targets may take. */
export const LISTING_PROCESS_RESERVE = 1;

/**
 * How many targets a fan-out works on at once: no more than ordinary calls can start together
 * (every process slot but the listing's), divided by the calls each target makes at once. So a
 * fan-out alone never leaves a target's call waiting in line until it is out of time; with more
 * targets it takes more rounds instead, within its stated bound.
 *
 * @param processes - `ORCA_MCP_CLI_PROCESSES`.
 * @param callsPerTarget - How many CLI calls one target's work makes at once.
 * @returns At least 1.
 * @example fanOutTargetsFor(8, 2) // 3
 */
export function fanOutTargetsFor(processes: number, callsPerTarget: number): number {
  return Math.max(1, Math.floor((processes - LISTING_PROCESS_RESERVE) / callsPerTarget));
}
