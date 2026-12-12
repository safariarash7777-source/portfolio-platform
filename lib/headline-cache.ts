import type { StoredMarketHeadline } from "./stored-headlines";

// Only the public four-row projection. Never return an expired entry while
// refreshing it. A failed refresh can retain a visibly stale snapshot.
export function createHeadlineReader(now = Date.now) {
  let slot: { binding: string; last?: StoredMarketHeadline; pending?: Promise<StoredMarketHeadline>; retryAt?: number } | undefined;
  return async (binding: string, load: () => Promise<StoredMarketHeadline>) => {
    if (slot?.binding !== binding) slot = { binding };
    const entry = slot;
    const age = now() - (entry.last?.readAt ?? 0);
    if (!entry.last || age < 0 || age >= 30_000) {
      if (!entry.retryAt || now() >= entry.retryAt) {
        entry.pending ??= Promise.resolve().then(load).then(snapshot => {
          entry.last = snapshot;
          entry.retryAt = undefined;
          return snapshot;
        }).catch(error => {
          entry.retryAt = now() + 5_000;
          throw error;
        }).finally(() => { entry.pending = undefined; });
        await entry.pending.catch(() => undefined);
      }
    }
    const result = entry.last;
    if (!result) throw new Error("Stored headline snapshot unavailable");
    const readAt = now();
    return {
      ...result,
      cacheAgeMs: Math.max(0, readAt - result.readAt),
      refreshFailed: entry.retryAt !== undefined,
      readAt,
      metrics: result.metrics.map(row => {
        if (row.state !== "ready") return row;
        const oldest = Math.min(row.sourceAt ?? 0, row.receivedAt ?? 0);
        return entry.retryAt !== undefined || readAt - oldest >= 1_800_000
          ? { ...row, state: "stale" as const } : row;
      }),
    };
  };
}
