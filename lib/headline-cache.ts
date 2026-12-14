import type { StoredMarketHeadline } from "./stored-headlines";

export const HEADLINE_TTL_SECONDS = 30;
const fallbackLimit = 30 * 60_000;

// The hosted read may be an older complete snapshot while revalidation is
// running. Keep its absolute readAt internally, separate from the response clock.
export function createHeadlineReader(now = Date.now) {
  let slot: { binding: string; last?: StoredMarketHeadline; pending?: Promise<void>; retryAt?: number } | undefined;
  return async (binding: string, load: () => Promise<StoredMarketHeadline>) => {
    if (slot?.binding !== binding) slot = { binding };
    const entry = slot;
    const age = now() - (entry.last?.readAt ?? 0);
    if (!entry.last || age < 0 || age >= HEADLINE_TTL_SECONDS * 1000) {
      if (!entry.retryAt || now() >= entry.retryAt) {
        entry.pending ??= Promise.resolve().then(load).then(snapshot => {
          const ageMs = now() - snapshot.readAt;
          if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= fallbackLimit) throw new Error("Unusable headline cache age");
          if (entry.last && entry.last.readAt <= now() &&
            (entry.last.readAt > snapshot.readAt ||
              ((entry.last.receivedAt ?? 0) > (snapshot.receivedAt ?? 0)))) {
            throw new Error("Regressed market reading");
          }
          entry.last = snapshot;
          entry.retryAt = undefined;
        }).catch(() => {
          entry.retryAt = now() + 5_000;
        }).finally(() => { entry.pending = undefined; });
        await entry.pending;
      }
    }
    const result = entry.last;
    const readAt = now();
    if (!result || readAt < result.readAt || readAt - result.readAt >= fallbackLimit)
      throw new Error("Stored headline snapshot unavailable");
    const cacheAgeMs = readAt - result.readAt;
    const retained = entry.retryAt !== undefined || cacheAgeMs >= HEADLINE_TTL_SECONDS * 1000;
    return {
      ...result,
      cacheAgeMs,
      refreshFailed: entry.retryAt !== undefined,
      retained,
      readAt,
      metrics: result.metrics.map(row => {
        if (row.state !== "ready") return row;
        const oldest = Math.min(row.sourceAt ?? 0, row.receivedAt ?? 0);
        return retained || readAt - oldest >= fallbackLimit ? { ...row, state: "stale" as const } : row;
      }),
    };
  };
}

// Next may return a stale projection while scheduling the same callback.
// Join that refresh instead of forcing the first visitor to wait another poll.
// The task is scoped to one cache read and never spans different bindings.
export async function readSharedProjection(
  read: () => Promise<StoredMarketHeadline>,
  shared: (load: () => Promise<StoredMarketHeadline>) => Promise<StoredMarketHeadline>,
  now = Date.now,
): Promise<StoredMarketHeadline> {
  let task: Promise<StoredMarketHeadline> | undefined;
  const refresh = () => task ??= Promise.resolve().then(read);
  const snapshot = await shared(refresh);
  const age = now() - snapshot.readAt;
  if (Number.isFinite(age) && age >= 0 && age < HEADLINE_TTL_SECONDS * 1000) return snapshot;
  try {
    const next = await refresh();
    if ((next.receivedAt ?? 0) < (snapshot.receivedAt ?? 0)) return snapshot;
    return next;
  } catch {
    // The local reader bounds this fallback and marks every ready row stale.
    return snapshot;
  }
}
