import type { StoredMarketHeadline } from "./stored-headlines";
import { DeadlineError, withDeadline } from "./deadline";

const keys = ["index-total", "index-equal", "usd", "gold18"];
const maxAge = 30 * 60_000;
const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const clock = (v: unknown): v is number => positive(v) && Number.isSafeInteger(v) && Number.isFinite(new Date(v).getTime());

function validate(input: unknown): StoredMarketHeadline {
  const snapshot = input as StoredMarketHeadline | null;
  if (!snapshot || !clock(snapshot.readAt) || !clock(snapshot.receivedAt) ||
      !Array.isArray(snapshot.metrics) || snapshot.metrics.length !== keys.length) throw Error("Incomplete market reading");
  const validClock = (n: unknown) => clock(n) && n <= snapshot.readAt + 120_000;
  if (!validClock(snapshot.receivedAt)) throw Error("Invalid market receipt");
  for (const [i, key] of keys.entries()) {
    const row = snapshot.metrics.find(x => x?.key === key);
    if (!row || row.unit !== (i < 2 ? "index" : "toman") ||
        !["ready", "unknown-time", "unavailable", "stale"].includes(row.state) ||
        (row.state === "unavailable" ? row.value !== null : !positive(row.value)) ||
        (row.sourceTime !== null && typeof row.sourceTime !== "string") ||
        (row.sourceAt !== null && !validClock(row.sourceAt)) ||
        (row.receivedAt !== null && !validClock(row.receivedAt)) ||
        (row.state === "ready" && (!row.sourceAt || !row.receivedAt ||
          snapshot.readAt - Math.min(row.sourceAt, row.receivedAt) >= maxAge))) throw Error("Invalid market metric");
  }
  if (!snapshot.metrics.some(x => positive(x.value))) throw Error("Market reading has no values");
  return snapshot;
}

// Explicit, versioned data attribute on the public ribbon. Only the four
// public rows enter it. Never execute, inject or scrape formatted HTML.
export function encodeRibbon(snapshot: StoredMarketHeadline) {
  const { readAt, receivedAt, metrics } = snapshot;
  return encodeURIComponent(JSON.stringify({ readAt, receivedAt, metrics }));
}

export function readRibbon(html: string): StoredMarketHeadline {
  const matches = html.matchAll(/\sdata-market-pulse-v1="([^"]{1,24576})"/g);
  const marker = matches.next().value?.[1];
  if (!marker || !matches.next().done) throw Error("Missing or ambiguous public ribbon");
  return validate(JSON.parse(decodeURIComponent(marker)));
}

export async function pollHeadline(signal: AbortSignal, read: typeof fetch = fetch) {
  const get = (path: string, type: string, child: AbortSignal) => read(path, {
    signal: child, cache: "no-store", credentials: "same-origin", redirect: "error", headers: { Accept: type },
  });
  const primary = await withDeadline(async child => {
    const res = await get("/api/market/headline", "application/json", child);
    if (res.headers.has("retry-after")) throw Error("Headline retry deferred");
    if ([502, 503, 504].includes(res.status)) return null;
    if (!res.ok) throw Error("Headline request failed");
    return validate(await res.json());
  }, 6500, signal).catch(error => {
    if (error instanceof DeadlineError && !signal.aborted) return null;
    throw error;
  });
  signal.throwIfAborted();
  if (primary) return primary;
  // This public SSR-only route reads the stored projection. It skips the
  // regular board, login and other feeds. No direct provider or database call.
  return withDeadline(async child => {
    const res = await get("/market?view=headlines", "text/html", child);
    if (!res.ok || !/^text\/html(?:;|$)/i.test(res.headers.get("content-type") ?? "")) throw Error("Passive read failed");
    const html = await res.text();
    if (html.length > 256_000) throw Error("Unexpected passive response size");
    return readRibbon(html);
  }, 6500, signal);
}

export function reconcileHeadline(previous: StoredMarketHeadline | null, next: StoredMarketHeadline): StoredMarketHeadline {
  if (!previous) return next;
  if ((previous.receivedAt ?? 0) > (next.receivedAt ?? 0) || previous.readAt > next.readAt) {
    return { ...previous, metrics: previous.metrics.map(row => row.state === "ready" ? { ...row, state: "stale" } : row) };
  }
  return { ...next, metrics: next.metrics.map(row => {
    const old = previous.metrics.find(item => item.key === row.key);
    if (!old || old.value === null || old.sourceAt === null || old.receivedAt === null) return row;
    const regression = row.value === null || (row.sourceAt ?? 0) < old.sourceAt || (row.receivedAt ?? 0) < old.receivedAt;
    if (!regression) return row;
    if (next.readAt - old.receivedAt >= maxAge) {
      return { ...row, state: row.value === null ? "unavailable" as const : "stale" as const };
    }
    return { ...old, state: "stale" as const };
  }) };
}
