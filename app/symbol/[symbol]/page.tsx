// صفحهٔ واحد نماد — T2 ممیزی: ادغام /data/[symbol] در /symbol/[symbol].
// سکشن‌ها: سرصفحهٔ قیمت زنده + آمار روز + (NAV/حباب صندوق) + تاریخچهٔ قیمت و جریان پول
// + دانلود CSV + کارت امتیاز (به‌زودی) + نمودارهای بنیادی کدال.
// قانون سخت: دادهٔ ناموجود «—» — هیچ عدد ساختگی.

import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";
import FundamentalCharts from "@/components/symbol/FundamentalCharts";
import MonthlySalesCharts from "@/components/symbol/MonthlySalesCharts";
import MonthlySalesComparison from "@/components/market/MonthlySalesComparison";
import { monthOffset } from "@/lib/fundamental/monthly-sales-screen";
import { lastCompletedMonth } from "@/lib/fundamental/monthly-sales-clocks";
import QuarterlyCharts from "@/components/symbol/QuarterlyCharts";
import HistoryChart, { type HistoryPoint } from "@/components/terminal/HistoryChart";
import HistoryRecovery from "@/components/symbol/HistoryRecovery";
import PriceNavChart, { type PriceNavPoint } from "@/components/symbol/PriceNavChart";
import FundAnalysisPanel from "@/components/fund/FundAnalysisPanel";
import AccountBridge from "@/components/account/AccountBridge";
import SymbolTabs from "@/components/symbol/SymbolTabs";
import SymbolLiveDetail from "@/components/symbol/SymbolLiveDetail";
import CodalReportsTab, { type StoredReport } from "@/components/symbol/CodalReportsTab";
import styles from "@/components/symbol/SymbolDossier.module.css";
import { withKnownMonthlyQuantities } from '@/lib/core/monthly-quantity';
import FundamentalReadNotice from "@/components/symbol/FundamentalReadNotice";
import { getAccess } from "@/lib/access";
import { resolveBackTarget } from "@/lib/market-nav";
import { getStoredIrMarket, type IrStockRow } from "@/lib/market-ir";
import { iranReadQuality, marketQualityLabel, sourceTime, withValidNav } from "@/lib/market-quality";
import { readFundamentals } from "@/lib/fundamental/registry";
import { isMillionRialUnit } from "@/lib/fundamental/units";
import { getSymbolHistory, readSymbolHistory } from "@/lib/core/history";
import {
  deriveQuarters,
  ttmSeries,
  peOf,
  type QuarterInput,
} from "@/lib/core/quarterly";
import { jalaliYmdToGregorian } from "@/lib/core/jalali";
import { getNavHistory } from "@/lib/core/navHistory";
import { bubbleSeries, summarizeBubble, bubbleWindow, liveBubble, navAtIso, type LiveBubble } from "@/lib/core/fundBubble";
import { peerGroupStats, peerPosition, liquidityStats, type PeerRow } from "@/lib/core/fundPeers";
import { getFxRates, latestRate } from "@/lib/core/fx";
import { netIndividualFlow } from "@/lib/core/engine";
import {
  toPersianDigits,
  formatToman,
  formatTomanShort,
  formatRialAsToman,
  formatSignedPercent,
  deltaColor,
  formatJalali,
  formatTehranClock,
} from "@/lib/format";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ symbol: string }>;
  /** `?from=` — مبدأی که کاربر از آن آمده؛ فقط برای مسیرِ بازگشت. */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { symbol } = await params;
  const s = decodeURIComponent(symbol);
  return {
    title: `نماد ${s} — قیمت، تاریخچه و تحلیل بنیادی`,
    description: `دادهٔ کامل نماد ${s}: قیمت روز، جریان پول حقیقی، تاریخچهٔ قیمت، دانلود دادهٔ خام و نمودارهای بنیادی کدال.`,
  };
}

function num(x: unknown): number | null {
  if (typeof x !== "number" || !isFinite(x)) return null;
  return x;
}

function Stat({ label, value, color, note }: { label: string; value: string; color?: string; note?: string }) {
  return (
    <div className={`card px-4 py-3 ${styles.stat}`}>
      <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
        {label}
      </p>
      <p
        className="mt-1 text-[15px] font-bold"
        style={{ color: color ?? "var(--heading)", fontVariantNumeric: "tabular-nums" }}
      >
        {value}
      </p>
      {/* «کهنه» و «ناموجود» دو حالتِ متفاوت‌اند و هر دو باید دیده شوند — عددِ
          کهنه بدونِ برچسب، از عددِ تازه قابلِ تشخیص نیست. */}
      {note ? (
        <p className="mt-0.5 text-[10.5px] leading-4" style={{ color: "var(--warning-ink)" }}>{note}</p>
      ) : null}
    </div>
  );
}

export default async function SymbolPage({ params, searchParams }: PageProps) {
  const { symbol } = await params;
  const sym = decodeURIComponent(symbol);
  const sp = searchParams ? await searchParams : {};
  const latestMonth = lastCompletedMonth();
  const reportMonths = Array.from({ length: 24 }, (_, i) => monthOffset(latestMonth, -i));
  const selectedMonth = typeof sp.period === "string" && reportMonths.includes(sp.period) ? sp.period : null;

  const [ir, historyRead, fundamentalRead, fxRates, navHistory, access] = await Promise.all([
    getStoredIrMarket(),
    readSymbolHistory(sym, 400),
    readFundamentals(sym, { reconcileMonthlyNotices: true }),
    getFxRates(),
    getNavHistory(sym, 400),
    getAccess(),
  ]);
  const history = historyRead.data;
  const storedFundamentals = fundamentalRead.data;
  const fundamentals = storedFundamentals?.n30 ? {
    ...storedFundamentals, n30: { ...storedFundamentals.n30, data: storedFundamentals.n30.data.map(withKnownMonthlyQuantities) },
  } : storedFundamentals;
  const fx = latestRate(fxRates);

  const all: IrStockRow[] = [...(ir?.stocks ?? []), ...(ir?.funds ?? [])];
  const quote = all.find((r) => r.id === sym) ?? null;
  const isFund = (ir?.funds ?? []).some((r) => r.id === sym);
  const now = Date.now();
  const quoteFamily = isFund ? "funds" : "stocks";
  // Same market quality rules, applied to this symbol's clock and family receipt.
  const quoteQuality = iranReadQuality(ir ? { ...ir, [quoteFamily]: quote ? [quote] : [] } : null, now).families[quoteFamily];
  const priceAt = sourceTime(quote?.sourceDate, quote?.sourceTime);
  const funds = (ir?.funds ?? []).map((row) => withValidNav(row, null, now));
  const fundQuote = funds.find((row) => row.id === sym) ?? null;
  const fundNavNote = fundQuote && fundQuote.navState !== "ready"
    ? `NAV: ${marketQualityLabel(fundQuote.navState)}${fundQuote.navReason ? ` · ${toPersianDigits(fundQuote.navReason)}` : ""}`
    : fundQuote?.navReason ? toPersianDigits(fundQuote.navReason) : undefined;
  // پیش‌فرض به نوعِ ابزار بستگی دارد؛ `?from=`ِ معتبر بر آن مقدم است.
  const back = resolveBackTarget(
    sp.from,
    isFund
      ? { href: "/market/funds", label: "دیده‌بان صندوق‌ها" }
      : { href: "/data", label: "بانک داده" },
  );

  const pct = num(quote?.closingChangePercent) ?? num(quote?.changePercent);
  const buyI = num(quote?.buyI);
  const sellI = num(quote?.sellI);
  const priceForFlow = num(quote?.closingPrice) ?? num(quote?.price);
  const flow =
    buyI != null && sellI != null && priceForFlow != null
      ? (buyI - sellI) * priceForFlow
      : null;

  const points: HistoryPoint[] = history.map((d) => ({
    time: Math.floor(new Date(`${d.trade_date}T00:00:00Z`).getTime() / 1000),
    close: d.close,
    netFlow: netIndividualFlow(d),
  }));

  // T3: فصل‌سازی ن-۱۰ با تفاضل زنجیره‌ای + P/E دوازده‌ماهه
  const quarterInputs: QuarterInput[] = (fundamentals?.n10Periods ?? []).map((p) => ({
    id: p.id,
    period_end: p.data.period_end,
    period_months: p.data.period_months,
    audited: p.data.audited,
    unit: p.data.unit,
    scope: p.scope,
    capital: p.data.capital,
    revenue: p.data.standalone.revenue,
    gross_profit: p.data.standalone.gross_profit,
    operating_profit: p.data.standalone.operating_profit,
    net_profit: p.data.standalone.net_profit,
  }));
  const quarters = deriveQuarters(quarterInputs);
  const ttm = ttmSeries(quarters);
  const hasQuarterMetrics = quarters.some(q => [q.revenue, q.grossProfit, q.operatingProfit, q.netProfit].some(value => num(value) !== null));
  const quarterlySourceTitle = `گزارش‌های ن-۱۰ شرکت — دوره‌های ${[...new Set(quarterInputs
    .filter(p => p.scope === "company" && isMillionRialUnit(p.unit))
    .map(p => toPersianDigits(p.period_end)))].join("، ")}`;
  // Report amounts validate comparability; eps_rial already means rial/share.
  const reportEps = fundamentals?.n10?.source.scope === "company" && isMillionRialUnit(fundamentals.n10.data.unit)
    ? num(fundamentals.n10.data.standalone.eps_rial) : null;

  // قیمت پایان فصل: تاریخچهٔ بلندتر فقط وقتی فصلی داریم (close به ریال است)
  const peHistory = ttm.length > 0 ? await getSymbolHistory(sym, 1500) : [];
  const peSeries = ttm.map((t) => {
    const g = jalaliYmdToGregorian(t.periodEnd);
    let pe: number | null = null;
    if (g) {
      const from = new Date(new Date(`${g}T00:00:00Z`).getTime() - 14 * 86400_000)
        .toISOString()
        .slice(0, 10);
      // آخرین روز معاملاتی در بازهٔ [g-14روز, g] — بدون درون‌یابی
      const inRange = peHistory.filter((d) => d.trade_date <= g && d.trade_date >= from);
      inRange.sort((a, b) => (a.trade_date < b.trade_date ? -1 : 1));
      const closeRial = inRange.length > 0 ? inRange[inRange.length - 1].close : null;
      pe = closeRial != null ? peOf(closeRial, t.epsTtm) : null;
    }
    return { label: t.label, pe };
  });

  // P/E جاری: قیمت روز (تومان) ×۱۰ = ریال ÷ آخرین EPS TTM
  const lastTtm = ttm.length > 0 ? ttm[ttm.length - 1] : null;
  const priceTomanNow = num(quote?.closingPrice) ?? num(quote?.price);
  const currentPe =
    lastTtm && priceTomanNow != null ? peOf(priceTomanNow * 10, lastTtm.epsTtm) : null;

  // M6: نمودار قیمت در برابر NAV — فقط روزهای دارای NAV ثبت‌شده (هیچ درون‌یابی)
  const navPoints: PriceNavPoint[] = navHistory.map((d) => ({
    time: Math.floor(new Date(`${d.trade_date}T00:00:00Z`).getTime() / 1000),
    nav: d.nav,
    close: d.close,
  }));

  /* ── تحلیلِ صندوق: حباب، هم‌گروه، نقدشوندگی ─────────────────────────────
   * همهٔ محاسبه در lib/core؛ اینجا فقط جمع‌آوریِ ورودی و صداکردنِ موتور. */
  const fundSeries = bubbleSeries(navHistory);
  const fundSummary = summarizeBubble(fundSeries);
  const fundWindows = isFund
    ? [
        { days: 30, label: "۳۰ روز", summary: bubbleWindow(fundSeries, 30) },
        { days: 90, label: "۹۰ روز", summary: bubbleWindow(fundSeries, 90) },
        { days: 180, label: "۶ ماه", summary: bubbleWindow(fundSeries, 180) },
      ]
    : [];

  // زمانِ NAV با **دقتش** می‌آید؛ اگر ساعت ثبت نشده باشد نما باید همین را بگوید.
  const fundNavAt = navAtIso(quote?.navDate ?? null, quote?.navTime ?? null, jalaliYmdToGregorian);
  // Receipt time cannot attest the price/NAV pairing. Keep diagnostic ages,
  // but take validity, reason and bubble from the same guard as the funds table.
  const fundLive: LiveBubble = { ...liveBubble({
    priceToman: num(quote?.closingPrice) ?? num(quote?.price),
    navToman: num(quote?.nav),
    navAt: fundNavAt?.iso ?? null,
    navPrecision: fundNavAt?.precision,
    priceAt: priceAt == null ? null : new Date(priceAt).toISOString(),
    now: new Date(now),
  }),
    state: fundQuote?.navState === "ready" ? "ready" : fundQuote?.navState === "stale" ? "stale" : "unavailable",
    bubblePercent: fundQuote?.bubblePercent ?? null,
    reason: fundQuote?.navReason ?? null,
  };

  // هم‌گروه: فقط صندوق‌های هم‌نوع، و فقط آن‌هایی که حبابِ معتبر دارند.
  const peerRows: PeerRow[] = funds.map((f) => ({
    id: f.id,
    type: f.type ?? null,
    value: f.bubblePercent,
  }));
  const fundPeer = isFund
    ? peerPosition(
        { id: sym, type: quote?.type ?? null, value: fundLive.bubblePercent },
        peerGroupStats(peerRows),
        peerRows,
      )
    : null;

  // نقدشوندگی از همان تاریخچه‌ای که بالا خوانده شد — بدونِ درخواستِ اضافه.
  const LIQUIDITY_WINDOW_DAYS = 90;
  const fundLiquidity = isFund
    ? liquidityStats(
        history.slice(-LIQUIDITY_WINDOW_DAYS).map((d) => ({
          trade_date: d.trade_date,
          value_traded: d.value_traded ?? null,
          volume: d.volume ?? null,
        })),
      )
    : null;

  // T5-2: فهرست گزارش‌های ذخیره‌شده (codal_reports) برای تب گزارش‌ها
  const storedReports: StoredReport[] = [];
  if (fundamentals?.n30) {
    const { source, data } = fundamentals.n30;
    const records = source.records;
    if (records?.length) {
      storedReports.push(...records.map(record => ({
        kind: "ن-۳۰", title: source.title,
        periodEnd: record.financialPeriodEnd, url: record.sourceUrl, record,
      })));
    } else {
      storedReports.push({ kind: "ن-۳۰", title: source.title,
        periodEnd: data[0]?.period_end ?? null, url: source.source_url ?? null });
    }
  }
  if (fundamentals?.n10) {
    const { source, data } = fundamentals.n10;
    const records = source.records;
    if (records?.length) {
      storedReports.push(...records.map(record => ({
        kind: "ن-۱۰", title: source.title,
        periodEnd: record.financialPeriodEnd, url: record.sourceUrl, record,
      })));
    } else {
      storedReports.push({ kind: "ن-۱۰", title: source.title,
        periodEnd: data.period_end ?? null, url: source.source_url ?? null });
    }
  }

  const fundamentalTab = (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">شناسنامهٔ بنیادی {sym}</h2>
        <Link prefetch={false} href="/market/screener" className="text-sm underline">غربال و مقایسهٔ شرکت‌ها</Link>
      </header>
      <FundamentalReadNotice readFailed={fundamentalRead.state === "error"} stale={fundamentalRead.state === "stale"} unitUnknown={fundamentals?.n30Unavailable?.unitUnknown} />
      {fundamentals?.monthlyNoticeReview?.unavailable && <p role="status">بررسی اطلاعیه‌های تازهٔ کدال ممکن نشد. فقط فروش‌های قبلاً تطبیق‌داده‌شده ممکن است نمایش داده شوند. وضعیت اصلاحیه‌های تازه نامعلوم است.</p>}
      {fundamentals?.monthlyNoticeReview?.periods.map(({period, reason, sources}) => (
        <p role="status" key={period}>فروش {toPersianDigits(period)} · {reason}. {sources.map((url, i) => (
          <a key={url} className="ms-2 underline" href={url}>اطلاعیهٔ کدال {toPersianDigits(i+1)}</a>
        ))}</p>
      ))}
      {fundamentals?.n30 && fundamentals.n30.data.length > 0 ? (
        <section>
          <MonthlySalesCharts
            reports={fundamentals.n30.data}
            productReports={storedFundamentals?.n30?.data}
            sourceTitle={fundamentals.n30.source.title}
            sourceUrl={fundamentals.n30.source.source_url}
          />
        </section>
      ) : fundamentalRead.state !== "error" ? <p role="status">گزارش فعالیت ماهانه با مبلغ و واحد معتبر برای این نماد در دسترس نیست.</p> : null}

    </>
  );

  return (
    <>
      <Navbar prefetch={false} />
      <main className={styles.page} style={{ background: "var(--bg)", minHeight: "calc(100vh - 72px)" }}>
        <div className="mx-auto w-full max-w-6xl px-5 pt-8 pb-16 space-y-6">
          {!ir ? (
            <p role="status" className="rounded-xl border p-4 text-sm" style={{ borderColor: "var(--line-strong)", color: "var(--warning-ink)" }}>
              دادهٔ تابلوی بازار از بانک داده در این بارگذاری دریافت نشد. گزارش‌های بنیادی از مسیر جداگانه خوانده می‌شوند؛ این وضعیت به معنی نبود گزارش شرکت نیست.
            </p>
          ) : null}
          <nav className={`flex flex-wrap items-center gap-1 text-xs ${styles.breadcrumb}`} aria-label="مسیر صفحه" style={{ color: "var(--text-3)" }}>
            <Link prefetch={false} href="/market" className="inline-flex min-h-11 items-center hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--navy-ink)] rounded" style={{ color: "var(--navy-ink)" }}>میز بازار</Link>
            <span aria-hidden="true">/</span>
            {/* ── مسیرِ بازگشتِ متناسب با مبدأ ────────────────────────────
                تا امروز ثابت بود: کاربری که از تابلوی سهام با فیلترِ صنعت آمده
                بود، به «بانکِ داده» فرستاده می‌شد — جایی که اصلاً نبوده. حالا
                `?from=` که جست‌وجو می‌گذارد خوانده می‌شود، و
                `resolveBackTarget` آن را با فهرستِ سفید می‌سنجد تا این پارامتر
                نتواند به مقصدِ بیرونی تبدیل شود. */}
            <Link prefetch={false} href={back.href} className="inline-flex min-h-11 items-center hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--navy-ink)] rounded" style={{ color: "var(--navy-ink)" }}>
              {back.label}
            </Link>
            <span aria-hidden="true">/</span>
            {sym}
          </nav>

          {/* سرصفحهٔ نماد */}
          <header className={`flex flex-wrap items-end justify-between gap-3 ${styles.header}`}>
            <div>
              <p className="text-xs font-bold" style={{ color: "var(--gold-ink)" }}>{isFund ? "صندوق" : "سهام"}</p>
              <h1 className="mt-1 font-display text-3xl font-extrabold" style={{ color: "var(--heading)" }}>
                {sym}
              </h1>
              <p className="mt-1 text-sm" style={{ color: "var(--text-2)" }}>
                {fundamentals?.n10?.data.company_name ?? quote?.faName ?? "—"}
                {quote?.industry ? ` · ${quote.industry}` : ""}
                {isFund && quote?.type ? ` · ${quote.type}` : ""}
              </p>
            </div>
            <div className={styles.quoteFocus}>
              <span>قیمت پایانی</span>
              <strong>{priceTomanNow != null ? formatToman(priceTomanNow) : "—"}</strong>
              <span>تغییر روز　<b>{pct != null ? formatSignedPercent(pct) : "—"}</b></span>
            </div>
            <div className={`flex flex-wrap items-center gap-2 ${styles.headerActions}`}>
              <a
                href={`/api/data/${encodeURIComponent(sym)}/history.csv`}
                className="btn-outline inline-flex min-h-11 items-center rounded-full border px-4 text-xs font-semibold"
                style={{ borderColor: "var(--line-strong)" }}
              >
                دانلود تاریخچه (CSV)
              </a>
              <div className={`space-y-1 text-[11px] ${styles.quoteMeta}`} style={{ color: "var(--text-3)" }}>
                <p role="status" style={{ color: quoteQuality.state === "ready" ? "var(--text-3)" : "var(--warning-ink)" }}>{marketQualityLabel(quoteQuality.state)}</p>
                <p>{priceAt != null ? `زمان قیمت: ${formatJalali(priceAt)} · ${formatTehranClock(priceAt)}` : "زمان معتبر قیمت نامشخص است"}</p>
                <p>{quoteQuality.receivedAt != null ? `دریافت اسنپ‌شات: ${formatJalali(quoteQuality.receivedAt)} · ${formatTehranClock(quoteQuality.receivedAt)}` : "زمان دریافت نامعلوم"}</p>
              </div>
            </div>
          </header>

          {!quote ? (
            <div className="rounded-xl border border-dashed p-4" role="status" style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}>
              <p className="text-sm font-bold" style={{ color: "var(--heading)" }}>دادهٔ جاری این نماد در اسنپ‌شات بازار نیست</p>
              <p className="mt-1 text-xs leading-6" style={{ color: "var(--text-3)" }}>تاریخچه و گزارش‌های ثبت‌شده، اگر موجود باشند، مستقل نمایش داده می‌شوند؛ مقدار جاری با صفر جایگزین نشده است.</p>
            </div>
          ) : null}

          {isFund ? (
            <section className="grid gap-3 rounded-xl border p-4 md:grid-cols-3" aria-labelledby="fund-reading-guide" style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
              <h2 id="fund-reading-guide" className="sr-only">راهنمای خواندن پروندهٔ صندوق</h2>
              <div>
                <p className="text-xs font-bold" style={{ color: "var(--heading)" }}>قیمت و NAV را هم‌زمان ببینید</p>
                <p className="mt-1 text-[11px] leading-6" style={{ color: "var(--text-3)" }}>حباب فقط وقتی معتبر است که زمان دو ورودی به هم نزدیک باشد.</p>
              </div>
              <div>
                <p className="text-xs font-bold" style={{ color: "var(--heading)" }}>بازهٔ واقعی را بخوانید</p>
                <p className="mt-1 text-[11px] leading-6" style={{ color: "var(--text-3)" }}>تعداد روز ثبت‌شده کنار نمودار و آمار نوشته می‌شود.</p>
              </div>
              <div>
                <p className="text-xs font-bold" style={{ color: "var(--heading)" }}>هم‌گروه و نقدشوندگی را جدا بسنجید</p>
                <p className="mt-1 text-[11px] leading-6" style={{ color: "var(--text-3)" }}>رتبهٔ حباب، اندازه یا کیفیت مدیریت صندوق را نشان نمی‌دهد.</p>
              </div>
            </section>
          ) : null}

          {/* T6 — هاب نماد با تب‌ها: نمای کلی · بنیادی · گزارش‌ها · مجامع */}
          <SymbolTabs
            overview={
              <div className="space-y-6">
                {/* M6: قیمت در برابر NAV — فقط برای صندوق‌ها */}
                {isFund && (
                  <section>
                    <h2 className="mb-3 font-display text-lg font-bold" style={{ color: "var(--heading)" }}>
                      قیمت در برابر NAV ابطال
                    </h2>
                    <PriceNavChart points={navPoints} />
                  </section>
                )}

                {/* حباب، هم‌گروه و نقدشوندگی — فقط صندوق‌ها */}
                {isFund && (
                  <FundAnalysisPanel
                    live={fundLive}
                    series={fundSeries}
                    summary={fundSummary}
                    windows={fundWindows}
                    peer={fundPeer}
                    liquidity={fundLiquidity}
                  />
                )}

                {/* تاریخچهٔ قیمت و جریان پول */}
                <section>
                  <h2 className="mb-3 font-display text-lg font-bold" style={{ color: "var(--heading)" }}>
                    تاریخچهٔ قیمت و جریان پول
                  </h2>
                  {points.length > 0 ? (
                    <HistoryChart points={points} />
                  ) : (
                    <div
                      className="rounded-xl border border-dashed p-6 text-center text-sm"
                      style={{ borderColor: "var(--line-strong)", color: "var(--text-3)" }}
                    >
                      {historyRead.state === "error"
                        ? <HistoryRecovery key={sym} symbol={sym}>خواندن تاریخچهٔ این نماد موفق نشد.</HistoryRecovery>
                        : "در نتیجهٔ خواندن فعلی، تاریخچه‌ای برای این نماد ثبت نشده است."}
                    </div>
                  )}
                </section>

                <div className="grid grid-cols-2 gap-3">            <Stat
                    label="ارزش معاملات"
                    value={formatRialAsToman(quote?.value)}
                  />
                  <Stat
                    label="ورود پول حقیقی (امروز)"
                    value={flow != null ? formatTomanShort(flow) : "—"}
                    color={flow != null ? deltaColor(flow) : undefined}
                  />
                </div>
                {isFund ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat
                      label="NAV ابطال"
                      value={num(quote?.nav) != null ? formatToman(quote!.nav as number) : "—"}
                      note={fundNavNote}
                    />
                    <Stat
                      label="NAV صدور"
                      value={num(quote?.navIssue) != null ? formatToman(quote!.navIssue as number) : "—"}
                      note={fundNavNote}
                    />
                    {/* ── حباب: یک عدد، یک موتور ────────────────────────────────
                        این کارت تا امروز `quote.bubblePercent` را نشان می‌داد — عددی
                        که **رله** خودش حساب کرده — در حالی که پنلِ تحلیلِ پایینِ همین
                        صفحه از `liveBubble()` استفاده می‌کرد. دو محاسبهٔ متفاوت روی
                        یک صفحه، هر دو با برچسبِ «حباب»: یکی ٪−۲٫۹ و دیگری ٪−۲٫۵۰.
                        حالا هر دو از همان `fundLive` می‌خوانند.
                        رنگ هم عوض شد: `deltaColor` حبابِ منفی را سبز می‌کرد، یعنی
                        «زیرِ NAV = مطلوب» — قضاوتی که سامانه اجازهٔ بیانش را ندارد. */}
                    <Stat
                      label="حباب"
                      value={
                        fundLive.bubblePercent != null
                          ? formatSignedPercent(fundLive.bubblePercent)
                          : "—"
                      }
                      color={fundLive.bubblePercent != null ? "var(--gold-ink)" : undefined}
                      note={fundNavNote}
                    />
                    <Stat label="تاریخ NAV" value={quote?.navDate ? toPersianDigits(quote.navDate) : "—"} />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat
                      label="P/E"
                      value={num(quote?.pe) != null ? toPersianDigits((quote!.pe as number).toFixed(1)) : "—"}
                    />
                    <Stat
                      label="EPS (ریال)"
                      value={
                        num(quote?.eps) != null
                          ? toPersianDigits(Math.round(quote!.eps as number).toLocaleString("en-US")).replace(/,/g, "٬")
                          : reportEps !== null
                            ? toPersianDigits(
                                reportEps.toLocaleString("en-US")
                              ).replace(/,/g, "٬")
                            : "—"
                      }
                    />
                    <Stat
                      label="ارزش بازار"
                      value={
                        formatRialAsToman(quote?.marketValue)
                      }
                    />
                    <Stat
                      label="حجم معاملات"
                      value={
                        num(quote?.volume) != null
                          ? toPersianDigits(Math.round(quote!.volume as number).toLocaleString("en-US")).replace(/,/g, "٬")
                          : "—"
                      }
                    />
                  </div>
                )}

                {/* T5-1 — دادهٔ زنده: عمق ۵سطحی، جریان حقیقی/حقوقی، کارت‌های ارزش‌گذاری */}
                {!isFund && (
                  <section>
                    <h2 className="mb-3 font-display text-lg font-bold" style={{ color: "var(--heading)" }}>
                      تابلوی زندهٔ نماد
                    </h2>
                    <SymbolLiveDetail symbol={sym} sections="market" />
                  </section>
                )}
              </div>
            }
            fundamental={
              <div className="space-y-6">{fundamentalTab}</div>
            }
            monthlyRecovery={!isFund ? <div className="space-y-3">
              <form action={`/symbol/${encodeURIComponent(sym)}#fundamental`} className="flex flex-wrap items-center gap-2">
                {typeof sp.from === "string" && <input type="hidden" name="from" value={back.href} />}
                <label>دورهٔ فروش ماهانه <select name="period" defaultValue={selectedMonth ?? latestMonth}>
                  {reportMonths.map(month => <option key={month} value={month}>{toPersianDigits(month)}</option>)}
                </select></label>
                <button className="underline" type="submit">نمایش مبلغ، نمودار و سند</button>
              </form>
              {(selectedMonth || (fundamentalRead.state === "error" && !fundamentals?.n30?.data.length)) &&
                <MonthlySalesComparison symbols={[sym]} period={selectedMonth ?? latestMonth} />}
            </div> : undefined}
            reports={
              <div className="space-y-6">
                <CodalReportsTab symbol={sym} stored={storedReports} readFailed={fundamentalRead.state === "error"} />
                {hasQuarterMetrics ? (
                  <QuarterlyCharts
                    quarters={quarters}
                    ttm={ttm}
                    peSeries={peSeries}
                    currentPe={currentPe}
                    sourceTitle={quarterlySourceTitle}
                  />
                ) : null}
                <section>
                  <h2 className="mb-3 font-display text-lg font-bold" style={{ color: "var(--heading)" }}>
                    تحلیل بنیادی (گزارش‌های کدال)
                  </h2>
                  <FundamentalCharts
                    readFailed={fundamentalRead.state === "error"}
                    fundamentals={{ ...fundamentals, symbol: sym, n10: fundamentals?.n10 ?? null, n30: null }}
                    fxRate={fx?.usd_toman ?? null}
                    fxRateDate={fx?.rate_date ?? null}
                    quarterlyPeChartReady={peSeries.filter(point => point.pe !== null).length >= 2}
                  />
                </section>
              </div>
            }
            assembly={<SymbolLiveDetail symbol={sym} sections="assembly" />}
          />

          {/* مسیرِ رفت‌وبرگشت: از این نماد به داشبورد، و از اینجا برگشت به میزِ بازار.
              فقط لینک — هیچ گیتِ دسترسی‌ای اینجا تصمیم نمی‌گیرد. */}
          <AccountBridge prefetch={false}
            access={access}
            /* مبدأ همراهِ مسیرِ بازگشت از حساب می‌رود؛ بدونِ آن، کاربری که از
               صفحهٔ نماد وارد می‌شود، لینکِ «برگشت»ش به پیش‌فرض برمی‌گردد. */
            returnTo={`/symbol/${encodeURIComponent(sym)}?from=${encodeURIComponent(back.href)}`}
            backTo={{ href: "/market", label: "برگشت به میزِ بازار" }}
          />

          {/* سلب مسئولیت — الزام قانون ۶ */}
          <p className="text-[11px] leading-6" style={{ color: "var(--text-3)" }}>
            همهٔ اعداد از گزارش‌های رسمی کدال، فید بازار و تاریخچهٔ ثبت‌شدهٔ سامانه استخراج و با کد
            محاسبه شده‌اند؛ دادهٔ ناموجود «—» نمایش داده می‌شود. این صفحه صرفاً اطلاع‌رسانی و آموزشی
            است و توصیهٔ خرید یا فروش نیست. مسئولیت تصمیم‌گیری با خود سرمایه‌گذار است.
          </p>
        </div>
      </main>
      <Footer prefetch={false} />
    </>
  );
}


