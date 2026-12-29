import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

type Subscription = { readonly id: string; readonly notifyOnCompletion: boolean };

/** Serialize changes per server so a stale write cannot replace a newer preference. */
export function createWebPushPreferenceSync(
  update: (environmentId: EnvironmentId, preference: Subscription) => Promise<boolean>,
) {
  const applied = new Map<EnvironmentId, Subscription>();
  const pending = new Map<EnvironmentId, Subscription>();
  const running = new Set<EnvironmentId>();
  return async (environmentId: EnvironmentId, preference: Subscription | null) => {
    if (!preference) {
      applied.delete(environmentId);
      pending.delete(environmentId);
      return;
    }
    pending.set(environmentId, preference);
    if (running.has(environmentId)) return;
    running.add(environmentId);
    try {
      while (pending.has(environmentId)) {
        const next = pending.get(environmentId)!;
        pending.delete(environmentId);
        const prior = applied.get(environmentId);
        if (prior?.id === next.id && prior.notifyOnCompletion === next.notifyOnCompletion) continue;
        if (await update(environmentId, next)) applied.set(environmentId, next);
        else applied.delete(environmentId);
      }
    } finally {
      running.delete(environmentId);
    }
  };
}
