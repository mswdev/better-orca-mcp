import type { TargetName } from "../../../fleet/target.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import type { BackendSubscription } from "../../backend.js";

/**
 * The open subscriptions, per target: enforces the per-target cap and closes them all at
 * shutdown. A subscription holds its place from the moment it is reserved, so subscriptions
 * still opening count toward the cap.
 */
export class SubscriptionRegistry {
  private readonly byTarget = new Map<TargetName, Set<BackendSubscription>>();

  /**
   * @param maxPerTarget - Subscriptions allowed per target.
   */
  constructor(private readonly maxPerTarget: number) {}

  /**
   * Takes a place for a subscription on a target.
   *
   * @param target - The target.
   * @param subscription - The subscription.
   * @param context - The call, for the error.
   * @throws OrcaBackendError `backend_unavailable` when the target is at its cap.
   */
  reserve(target: TargetName, subscription: BackendSubscription, context: CallContext): void {
    const open = this.byTarget.get(target) ?? new Set<BackendSubscription>();
    if (open.size >= this.maxPerTarget) {
      throw callError(
        context,
        "backend_unavailable",
        `This target already has ${this.maxPerTarget} open subscriptions; close one first.`,
      );
    }
    open.add(subscription);
    this.byTarget.set(target, open);
  }

  /**
   * Gives a subscription's place back.
   *
   * @param target - The target.
   * @param subscription - The subscription.
   */
  release(target: TargetName, subscription: BackendSubscription): void {
    const open = this.byTarget.get(target);
    open?.delete(subscription);
    if (open?.size === 0) {
      this.byTarget.delete(target);
    }
  }

  /**
   * Closes every open subscription.
   *
   * @returns Resolves once all are closed.
   */
  async closeAll(): Promise<void> {
    const all = [...this.byTarget.values()].flatMap((open) => [...open]);
    await Promise.all(all.map((subscription) => subscription.close()));
  }
}
