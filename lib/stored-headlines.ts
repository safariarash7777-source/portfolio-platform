import { indexChangePercent, type HeadlineMetric } from "./core/marketHeadline";
import { withDeadline } from "./deadline";
import { fetchStoredMarketRows } from "./market-ir";
import { type DataQuality, type IranFamily, parseSnapshotQuality, sourceTime, validTimestamp } from "./market-quality";

export type MarketHeadlineKey = "index-total" | "index-equal" | "usd" | "gold18";

export interface StoredHeadlineMetric extends HeadlineMetric {
  key: MarketHeadlineKey;
  sourceAt: number | null;
  sourceDate: string | null;
  sourceTime: string | null;
  receivedAt: number | null;
  state: DataQuality;
  marketClosed?: boolean;
}

export interface StoredMarketHeadline {
  metrics: StoredHeadlineMetric[];
  receivedAt: number | null;
  readAt: number;
}

const definitions = [
  { key: "index-total", label: "شاخص کل", unit: "index", family: "indices", field: "total", change: "totalChange", note: null },
  { key: "index-equal", label: "شاخص هم‌وزن", unit: "index", family: "indices", field: "equalWeight", change: "equalWeightChange", note: "وزن برابر برای همهٔ نمادها" },
  { key: "usd", label: "دلار آزاد", unit: "toman", family: "currency", id: "USD", note: null },
  { key: "gold18", label: "طلای ۱۸ عیار", unit: "toman", family: "gold", id: "IR_GOLD_18K", note: "هر گرم" },
] as const;

const staleAfter = 30 * 60_000;
const futureTolerance = 2 * 60_000;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function string(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function buildStoredMarketHeadline(snapshot: Record<string, unknown>, readAt: number): StoredMarketHeadline {
  const validClock = (value: unknown) => {
    const clock = validTimestamp(value);
    return clock !== null && clock <= readAt + futureTolerance ? clock : null;
  };
  const receivedAt = validClock(snapshot.receivedAt);
  const quality = parseSnapshotQuality(snapshot.quality);
  const quote = (family: IranFamily, id: string) => {
    const rows = snapshot[family];
    if (!Array.isArray(rows)) return null;
    const matches = rows.map(record).filter(row => row?.id === id && row.unit === "toman");
    return matches.length === 1 ? matches[0] : null;
  };
  const metrics = definitions.map((definition): StoredHeadlineMetric => {
    const { key, label, unit, family, note } = definition;
    const index = definition.unit === "index";
    const row = index ? record(snapshot.indices) : quote(family, definition.id);
    const raw = number(index ? row?.[definition.field] : row?.price);
    const metadata = quality?.families[family];
    const value = raw !== null && raw > 0 && metadata?.state !== "unavailable" && metadata?.state !== "empty" ? raw : null;
    const sourceDate = value === null ? null : string(index ? row?.date : row?.sourceDate);
    const sourceClock = value === null ? null : string(index ? row?.time : row?.sourceTime);
    const sourceAt = validClock(sourceTime(sourceDate, sourceClock));
    const familyReceipt = snapshot.quality === undefined ? receivedAt : validClock(metadata?.receivedAt);
    let state: DataQuality;
    if (value === null) state = "unavailable";
    else if (metadata?.retained || quality?.state === "error") state = "stale";
    else if (sourceAt === null || familyReceipt === null) state = "unknown-time";
    else if (readAt - Math.min(sourceAt, familyReceipt) >= staleAfter) state = "stale";
    else state = "ready";
    return {
      key, label, unit, value, note, state, sourceAt, sourceDate, sourceTime: sourceClock,
      receivedAt: familyReceipt,
      ...(index && row?.state === "بسته" ? { marketClosed: true } : {}),
      coverage: null,
      changePercent: value === null ? null : index
        ? indexChangePercent(value, number(row?.[definition.change]))
        : number(row?.changePercent),
      absentReason: value === null ? "دادهٔ ثبت‌شدهٔ این سنجه در دسترس نیست" : null,
    };
  });
  return { metrics, receivedAt, readAt };
}

const query = new URLSearchParams({
  select: "indices:payload->indices,gold:payload->gold,currency:payload->currency,receivedAt:payload->fetchedAt,quality:payload->snapshotQuality",
  key: "eq.latest",
  limit: "1",
});

export interface HeadlineFailure {
  stage: "configuration" | "headers" | "http" | "body" | "snapshot";
  reason: "missing" | "transport" | "deadline" | "status" | "invalid" | "cancelled";
  http: number | null;
  elapsedMs: number;
  attempts: number;
}

/** Reads a single compact JSON projection via the same generated public database bindings as Production. */
export async function readStoredMarketHeadline(
  options: { onFailure?: (info: HeadlineFailure) => void; read?: typeof fetch; signal?: AbortSignal; environment?: { url?: string; anon?: string } } = {},
): Promise<StoredMarketHeadline | null> {
  const { url, anon } = options.environment ?? {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
  const start = performance.now();
  let stage: HeadlineFailure["stage"] = "configuration";
  let http: number | null = null;
  let attempts = 0;
  let reported = false;
  function failed(reason: HeadlineFailure["reason"]) {
    if (!reported) {
      reported = true;
      options.onFailure?.({ stage, reason, http, attempts, elapsedMs: Math.round(performance.now() - start) });
    }
    return null;
  }
  if (!url || !anon) return failed("missing");
  stage = "headers";
  try {
    return await withDeadline(async (signal) => {
      const response = await fetchStoredMarketRows(
        url.replace(/\/+$/, "") + "/rest/v1/ir_market_snapshots?" + query,
        { headers: { apikey: anon, Authorization: "Bearer " + anon, Accept: "application/json" }, cache: "no-store", signal },
        (input, init) => { attempts++; return (options.read ?? fetch)(input, init); },
        1600,
      );
      signal.throwIfAborted();
      http = response.status;
      if (!response.ok) {
        stage = "http";
        return failed("status");
      }
      stage = "body";
      const rows: unknown = await response.json();
      signal.throwIfAborted();
      stage = "snapshot";
      const snapshot = Array.isArray(rows) && rows.length === 1 ? record(rows[0]) : null;
      if (!snapshot) return failed("invalid");
      const frame = buildStoredMarketHeadline(snapshot, Date.now());
      if (!frame.receivedAt || !frame.metrics.some(m => m.value !== null)) return failed("invalid");
      return frame;
    }, 4200, options.signal);
  } catch (error) {
    if (options.signal?.aborted) return failed("cancelled");
    if (error instanceof Error && error.name === "DeadlineError") return failed("deadline");
    return failed(error instanceof SyntaxError ? "invalid" : "transport");
  }
}

export async function readStoredHeadlines(options?: Parameters<typeof readStoredMarketHeadline>[0]): Promise<StoredMarketHeadline> {
  const snapshot = await readStoredMarketHeadline(options);
  if (!snapshot) throw new Error("Stored headline snapshot unavailable");
  return snapshot;
}
