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
  const { readAt, receivedAt, metrics, cacheAgeMs, refreshFailed } =
    snapshot as StoredMarketHeadline & { cacheAgeMs?: number; refreshFailed?: boolean };
  return encodeURIComponent(JSON.stringify({ readAt, receivedAt, metrics, cacheAgeMs, refreshFailed }));
}

export function readRibbon(html: string): StoredMarketHeadline {
  const matches = html.matchAll(/\sdata-market-pulse-v1="([^"]{1,24576})"/g);
  const marker = matches.next().value?.[1];
  if (!marker || !matches.next().done) throw Error("Missing or ambiguous public ribbon");
  return validate(JSON.parse(decodeURIComponent(marker)));
}

// The server echoes a new challenge for each poll, including a handled 503.
// Date alone can be replayed by a cache. Client wall time is diagnostic only.
const observed = new WeakMap<StoredMarketHeadline, { server: number | null; tick: number }>();
const maxResponseAge = 120_000;
function ageAtDisplay(snapshot: StoredMarketHeadline, server: number | null, tick: number) {
  const meta = snapshot as StoredMarketHeadline & { cacheAgeMs?: number; refreshFailed?: boolean };
  const cached = meta.cacheAgeMs ?? 0;
  const age = server === null ? Infinity : server - snapshot.readAt;
  const expired = !Number.isSafeInteger(cached) || cached < 0 ||
    age + cached >= maxResponseAge || meta.refreshFailed === true;
  const aged = { ...snapshot, metrics: snapshot.metrics.map(row => {
    if (row.state !== "ready") return row;
    const floor = Math.min(row.sourceAt ?? 0, row.receivedAt ?? 0, snapshot.receivedAt ?? 0);
    if (server === null || age < -2000 || expired || server - floor >= maxAge)
      return { ...row, state: "stale" as const };
    return row;
  }) };
  observed.set(aged, { server, tick });
  return aged;
}

export function atDisplay(snapshot: StoredMarketHeadline) {
  const anchor = observed.get(snapshot);
  const tick = performance.now();
  const elapsed = anchor ? tick - anchor.tick : -1;
  return ageAtDisplay(snapshot, anchor?.server && elapsed >= 0 ? anchor.server + elapsed : null, tick);
}

export async function pollHeadline(signal: AbortSignal, read: typeof fetch = fetch) {
  const nonce = crypto.randomUUID();
  const started = performance.now();
  let stamp: number | null = null;
  const accept = (data: StoredMarketHeadline, response: Response) => {
    const age = Number(response.headers.get("age") ?? "0");
    const tick = performance.now();
    const cacheHit = /^(HIT|STALE)$/i.test(response.headers.get("x-vercel-cache") ?? "");
    const trusted = stamp !== null && tick >= started && age === 0 && !cacheHit;
    return ageAtDisplay(data, trusted ? stamp! + tick - started : null, tick);
  };
  const get = (path: string, type: string, child: AbortSignal) => read(path, {
    signal: child, cache: "no-store", credentials: "same-origin", redirect: "error",
    headers: { Accept: type, "X-Market-Check": nonce },
  });
  const primary = await withDeadline(async child => {
    const res = await get("/api/market/headline", "application/json", child);
    const server = Number(res.headers.get("x-market-now"));
    if (res.headers.get("x-market-check") === nonce && clock(server)) stamp = server;
    if (res.headers.has("retry-after")) throw Error("Headline retry deferred");
    if ([502, 503, 504].includes(res.status)) return null;
    if (!res.ok) throw Error("Headline request failed");
    return accept(validate(await res.json()), res);
  }, 6500, signal).catch(error => {
    if (error instanceof DeadlineError && !signal.aborted) return null;
    throw error;
  });
  signal.throwIfAborted();
  if (primary) return primary;
  return withDeadline(async child => {
    const res = await get("/market?view=headlines", "text/html", child);
    if (!res.ok || !/^text\/html(?:;|$)/i.test(res.headers.get("content-type") ?? "")) throw Error("Passive read failed");
    const html = await res.text();
    if (html.length > 256_000) throw Error("Unexpected passive response size");
    return accept(readRibbon(html), res);
  }, 6500, signal);
}

export function reconcileHeadline(previous: StoredMarketHeadline | null, incoming: StoredMarketHeadline): StoredMarketHeadline {
  const next = atDisplay(incoming);
  if (!previous) return next;
  if ((previous.receivedAt ?? 0) > (next.receivedAt ?? 0) || previous.readAt > next.readAt) {
    return { ...previous, metrics: previous.metrics.map(row => row.state === "ready" ? { ...row, state: "stale" } : row) };
  }
  const reconciled = { ...next, metrics: next.metrics.map(row => {
    const old = previous.metrics.find(item => item.key === row.key);
    if (!old || old.value === null || old.sourceAt === null || old.receivedAt === null) return row;
    const regression = row.value === null || (row.sourceAt ?? 0) < old.sourceAt || (row.receivedAt ?? 0) < old.receivedAt;
    if (!regression) return row;
    return { ...old, state: "stale" as const };
  }) };
  observed.set(reconciled, observed.get(next)!);
  return reconciled;
}
