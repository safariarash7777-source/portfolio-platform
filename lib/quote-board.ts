import { sourceTime } from "./market-quality";
import type { IrCommodityRow, IrRow } from "./market-ir";
import type { TrendSeries } from "./core/trend";

const TROY_OZ_G = 31.1034768;
const COIN_PURE_G = 7.3197; // same physical specification used in the FX desk
const ALIGN_MS = 30 * 60 * 1000;
const STORED_LIMIT = 72 * 60 * 60 * 1000;
export interface QuoteBubble {
  amount: number;
  percent: number;
  fairValue: number;
  basis: "world-spot" | "domestic-gold" | "world-silver-spot";
  quality: "aligned" | "stored";
}

export const QUOTE_BUBBLE_IDS = ["IR_GOLD_18K", "IR_COIN_EMAMI", "IR_SILVER_999"] as const;
export type QuoteBubbleId = typeof QUOTE_BUBBLE_IDS[number];
export type QuoteBubbleAbsence = "missing-quote" | "missing-benchmark" | "unknown-unit" | "invalid-clock" | "expired" | "misaligned";

const positive = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const clock = (r?: IrRow) => sourceTime(r?.sourceDate, r?.sourceTime);
const preciselyDatedCommodity = (r: IrCommodityRow) => {
  const stated = sourceTime(r.date, r.time);
  const epoch = r.timeUnix === null || !Number.isSafeInteger(r.timeUnix) || r.timeUnix <= 0 ? null : r.timeUnix * 1000;
  if (epoch !== null && stated !== null && Math.abs(epoch - stated) >= 60_000) return null;
  if (epoch !== null && (r.date !== null || r.time !== null) && stated === null) return null;
  return epoch ?? stated;
};
const unique = <T extends { id: string }>(rows: readonly T[], id: string) => {
  const matches = rows.filter(r => r.id === id);
  return matches.length === 1 ? matches[0] : undefined;
};

export function buildQuoteBubbleSnapshot(
  gold: IrRow[], currency: IrRow[], now = Date.now(), commodities: readonly IrCommodityRow[] = [],
): { quoteBubbles: Record<QuoteBubbleId, QuoteBubble | null>; quoteBubbleAbsence: Partial<Record<QuoteBubbleId, QuoteBubbleAbsence>> } {
  const quoteBubbles: Record<QuoteBubbleId, QuoteBubble | null> = { IR_GOLD_18K: null, IR_COIN_EMAMI: null, IR_SILVER_999: null };
  const quoteBubbleAbsence: Partial<Record<QuoteBubbleId, QuoteBubbleAbsence>> = {};
  const gram = unique(gold,"IR_GOLD_18K"), coin = unique(gold,"IR_COIN_EMAMI");
  const goldSpot = unique(gold,"XAUUSD"), fx = unique(currency,"USD");
  const silver = unique(commodities,"IR_SILVER_999"), silverSpot = unique(commodities,"XAGUSD");
  const evaluate = (
    id: QuoteBubbleId, quote: number | null | undefined, benchmarks: (number | null | undefined)[], units: boolean,
    clocks: (number | null)[], fair: number, basis: QuoteBubble["basis"],
  ) => {
    const fail = (reason: QuoteBubbleAbsence) => { quoteBubbleAbsence[id] = reason; };
    if (!positive(quote)) return fail("missing-quote");
    if (!benchmarks.every(positive)) return fail("missing-benchmark");
    if (!units || !positive(fair)) return fail("unknown-unit");
    if (!Number.isFinite(now) || !clocks.every((at): at is number => at !== null && Number.isFinite(at) && at <= now)) return fail("invalid-clock");
    const oldest = Math.min(...clocks);
    if (now - oldest > STORED_LIMIT) return fail("expired");
    if (Math.max(...clocks) - oldest > ALIGN_MS) return fail("misaligned");
    quoteBubbles[id] = { amount: Math.round(quote - fair), percent: Math.round((quote / fair - 1) * 10000) / 100,
      fairValue: Math.round(fair), basis, quality: now - oldest > ALIGN_MS ? "stored" : "aligned" };
  };
  evaluate("IR_GOLD_18K", gram?.price, [goldSpot?.price,fx?.price],
    gram?.unit==="toman" && goldSpot?.unit==="usd" && fx?.unit==="toman",
    [clock(gram),clock(goldSpot),clock(fx)], (goldSpot?.price??NaN)*(fx?.price??NaN)*.75/TROY_OZ_G, "world-spot");
  evaluate("IR_COIN_EMAMI", coin?.price, [gram?.price], coin?.unit==="toman" && gram?.unit==="toman",
    [clock(coin),clock(gram)], (gram?.price??NaN)*COIN_PURE_G/.75, "domestic-gold");
  // Existing stored XAGUSD is expressly named an ounce in the raw provider row. The market has no
  // known domestic silver row yet. Require an explicit per-gram 999 contract, never labels alone.
  const domesticUnits = silver?.massUnit === "g" && silver.purityPermille === 999 && (silver.unit === "تومان" || silver.unit === "toman");
  const spotUnits = silverSpot?.unit === "دلار" || silverSpot?.unit === "usd";
  const spotWeight = silverSpot?.massUnit === "troy-oz" || (silverSpot?.massUnit == null && /^(?:اونس|انس) نقره$/.test(silverSpot?.name ?? ""));
  evaluate("IR_SILVER_999", silver?.price, [silverSpot?.price,fx?.price],
    domesticUnits && spotUnits && spotWeight && fx?.unit === "toman",
    [silver ? preciselyDatedCommodity(silver):null,silverSpot ? preciselyDatedCommodity(silverSpot):null,clock(fx)],
    (silverSpot?.price??NaN)*(fx?.price??NaN)*.999/TROY_OZ_G, "world-silver-spot");
  return { quoteBubbles, quoteBubbleAbsence };
}

export function buildQuoteBubbles(gold: IrRow[], currency: IrRow[], now = Date.now(), commodities: readonly IrCommodityRow[] = []) {
  return buildQuoteBubbleSnapshot(gold,currency,now,commodities).quoteBubbles;
}

export type QuoteGroup = "gold" | "currency" | "funds" | "stocks" | "crypto";
export interface Quote { id: string; faName: string; price: number; unit?: "toman" | "usd"; changePercent?: number | null; change?: number | null; change24h?: number | null; symbol?: string; sourceDate?: string | null; sourceTime?: string | null; }
export interface QuoteBoardFeed {
  ir?: Partial<Record<QuoteGroup, Quote[]>> & { commodities?: Quote[] } | null;
  crypto?: Quote[]; goldGlobal?: Quote[];
  quoteBubbles?: Record<string, QuoteBubble | null>; quoteBubbleAbsence?: Partial<Record<QuoteBubbleId, QuoteBubbleAbsence>>; quoteTrends?: TrendSeries[]; fetchedAt?: number;
  availability?: { iran?: { families?: Partial<Record<QuoteGroup, { state: string; retained?: boolean; sourceState?: string | null }>> }; global?: { state: string } };
}
export const QUOTE_GROUPS: { id: QuoteGroup; label: string }[] = [
  { id: "gold", label: "طلا و سکه" }, { id: "currency", label: "ارز" },
  { id: "crypto", label: "رمزارز" }, { id: "funds", label: "صندوق‌ها" }, { id: "stocks", label: "سهام" },
];
export const QUOTE_ORDER = ["USD", "IR_GOLD_18K", "IR_COIN_EMAMI", "bitcoin"];
const globalRows = (rows: Quote[] = []) => rows.map(q => ({...q, unit: "usd" as const}));
export function quoteGroups(feed: QuoteBoardFeed | null) {
  return QUOTE_GROUPS.map(g => {
    // Keep equivalent listings from different supported instruments distinct, e.g. XAUUSD and PAXG.
    const local = feed?.ir?.[g.id] ?? [];
    const global = g.id === "gold" ? globalRows(feed?.goldGlobal) : g.id === "crypto" ? globalRows(feed?.crypto) : [];
    const known = new Set(global.map(q => q.id));
    return {...g, rows: [...local.filter(q => !known.has(q.id)), ...global].filter(q => Number.isFinite(q.price) && q.price > 0)};
  });
}
export function quoteDirection(previous: number | undefined, next: number): "up" | "down" | null {
  return previous == null || previous === next ? null : previous < next ? "up" : "down";
}

export function acceptsQuoteTick(feed: QuoteBoardFeed, group: QuoteGroup, current: Quote, previous: Quote | undefined, now = Date.now()): boolean {
  if (!previous) return false;
  const global = feed.crypto?.some(r=>r.id===current.id) || feed.goldGlobal?.some(r=>r.id===current.id);
  if (global) return feed.availability?.global?.state === "ready";
  const family = feed.availability?.iran?.families?.[group];
  if (!family || family.retained || family.sourceState === "stale" || family.sourceState === "unavailable") return false;
  const curr = sourceTime(current.sourceDate,current.sourceTime), prev = sourceTime(previous.sourceDate,previous.sourceTime);
  return curr !== null && curr <= now && now-curr <= ALIGN_MS && (prev === null || curr >= prev);
}
