import type { StoredMarketHeadline, StoredHeadlineMetric } from "./stored-headlines";
import { sourceTime } from "./market-quality";
import { withDeadline } from "./deadline";

type Frame = StoredMarketHeadline & { refreshFailed?: boolean; cacheAgeMs?: number };
export type Reserve = (binding: string, candidate: StoredMarketHeadline | null) => Promise<StoredMarketHeadline | null>;
const keys = ["index-total", "index-equal", "usd", "gold18"];
const maxRetention = 7 * 86400_000;
const valid = (t: unknown, now: number): t is number => typeof t === "number" &&
  Number.isSafeInteger(t) && t > 0 && t <= now + 120_000 && now - t < maxRetention;

export function complete(frame: Frame | null, now: number) {
  return frame && !frame.refreshFailed && valid(frame.readAt, now) && valid(frame.receivedAt, frame.readAt) && valid(frame.receivedAt, now) &&
    Array.isArray(frame.metrics) && frame.metrics.length === keys.length &&
    frame.metrics.every((r, i) => r?.key === keys[i] && r.unit === (i < 2 ? "index" : "toman") &&
      (r.state === "ready" || r.state === "stale") && r.value !== null && Number.isFinite(r.value) && r.value > 0 &&
      valid(r.receivedAt, frame.receivedAt!) && valid(r.sourceAt, r.receivedAt) && valid(r.sourceAt, now) &&
      typeof r.sourceDate === "string" && typeof r.sourceTime === "string" &&
      sourceTime(r.sourceDate, r.sourceTime) === r.sourceAt);
}

function retained(row: StoredHeadlineMetric): StoredHeadlineMetric {
  return { ...row, state: "stale" };
}

// Called only on a live refresh or failure. A reserve is optional and may
// disappear on eviction. Never use it to authenticate a current price.
export async function withHeadlineReserve(binding: string, read: () => Promise<Frame>,
  reserve: Reserve, clock = Date.now, timeout = 180): Promise<Frame> {
  const frame = await read().catch(() => null);
  const now = clock();
  const live = frame && valid(frame.readAt, now) && valid(frame.receivedAt, frame.readAt)
    && frame.metrics.some(r => r.value !== null && r.value > 0 && Number.isFinite(r.value)) ? frame : null;
  const seed = live && complete(live, now) ? live : null;
  const copy = await withDeadline(() => reserve(binding, seed), timeout).catch(() => null);
  if (!copy || !complete(copy, clock())) {
    if (live) return live;
    throw new Error("Stored headline snapshot unavailable");
  }
  if (!live || copy.receivedAt! > live.receivedAt! || copy.readAt > live.readAt) {
    return { ...copy, readAt: now, cacheAgeMs: Math.max(0, now - copy.readAt) + ((copy as Frame).cacheAgeMs ?? 0),
      refreshFailed: true, metrics: copy.metrics.map(retained) };
  }
  return { ...live, metrics: live.metrics.map((row, i) => {
    const old = copy.metrics[i];
    if (old.key !== row.key || old.unit !== row.unit) return row;
    return row.value === null || (row.sourceAt ?? 0) < old.sourceAt! || (row.receivedAt ?? 0) < old.receivedAt!
      ? retained(old) : row;
  }) };
}
