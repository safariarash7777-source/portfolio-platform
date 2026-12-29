import { type Reserve, withHeadlineReserve } from "./headline-reserve";
import type { StoredMarketHeadline } from "./stored-headlines";

// Only the public four-row projection. Never return an expired entry while
// refreshing it. A failed refresh can retain a visibly stale snapshot.
export function createHeadlineReader(now = Date.now, reserve?: Reserve) {
  type Frame = StoredMarketHeadline & { refreshFailed?: boolean; cacheAgeMs?: number };
  let slot: { binding: string; last?: Frame; pending?: Promise<Frame>; retryAt?: number } | undefined;
  return async (binding: string, load: () => Promise<StoredMarketHeadline>) => {
    if (slot?.binding !== binding) slot = { binding };
    const entry = slot;
    const age = now() - (entry.last?.readAt ?? 0);
    if (!entry.last || age < 0 || age >= 30_000 || entry.retryAt !== undefined) {
      if (!entry.retryAt || now() >= entry.retryAt) {
        entry.pending ??= Promise.resolve().then(async (): Promise<Frame> => {
          const incoming = reserve ? await withHeadlineReserve(binding, load, reserve, now) : await load();
          const old = entry.last;
          if (!incoming.receivedAt || !incoming.metrics.some(r => r.value !== null && r.value > 0) ||
            (old?.receivedAt ?? 0) > incoming.receivedAt) throw new Error("Missing or regressing market batch");
          if (!old) return incoming;
          return { ...incoming, metrics: incoming.metrics.map(r => {
            const prev = old.metrics.find(p => p.key === r.key && p.unit === r.unit);
            if (!prev?.value || !prev.receivedAt || !prev.sourceAt) return r;
            if (r.value === null || (r.receivedAt ?? 0) < prev.receivedAt || (r.sourceAt ?? 0) < prev.sourceAt)
              return { ...prev, state: "stale" as const };
            return r;
          }) };
        }).then(snapshot => {
          entry.last = snapshot;
          entry.retryAt = snapshot.refreshFailed ? now() + 5_000 : undefined;
          return snapshot;
        }).catch(error => {
          entry.retryAt = now() + 5_000;
          throw error;
        }).finally(() => { entry.pending = undefined; });
        await entry.pending.catch(() => undefined);
      }
    }
    const result = entry.last;
    if (!result || (entry.retryAt && now() - result.readAt + (result.cacheAgeMs ?? 0) >= 7 * 86400_000)) throw new Error("Stored headline snapshot unavailable");
    const readAt = now();
    return {
      ...result,
      cacheAgeMs: Math.max(0, readAt - result.readAt) + (result.cacheAgeMs ?? 0),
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
