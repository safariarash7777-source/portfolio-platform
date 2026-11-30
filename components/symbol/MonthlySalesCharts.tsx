"use client";
// T1 — بخش «شناسنامهٔ بنیادی نماد» (دادهٔ ماهانهٔ ن-۳۰): پنج چارت سؤال‌محور.
// فقط وقتی دادهٔ ن-۳۰ هست رندر می‌شود (والد سرور تصمیم می‌گیرد).
// همهٔ محاسبات در lib/core/monthlyReport.ts (خالص، تست‌دار) — این‌جا فقط نمایش.
// قواعد: گپ واقعی برای ماه غایب (connectNulls=false)، واحد صریح روی محور،
// روایت template‌ای قطعی زیر هر چارت، رنگ فقط از توکن‌ها.

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ProductHistory from "@/components/symbol/ProductHistory";
import { toPersianDigits } from "@/lib/format";
import type { CodalN30Data } from "@/lib/fundamental/types";
import { monthlyMarket, withKnownMonthlyQuantities } from "@/lib/core/monthly-quantity";
import {
  JALALI_MONTHS,
  buildMonthlySales,
  comparableMonthlyReports,
  dedupeByMonth,
  monthlyMeasureLabel,
  meaningfulRate,
  narrativeCumulative,
  narrativeMix,
  narrativeMonthlyVsAvg,
  narrativeProdVsSales,
  narrativeRate,
  type MonthlySales,
  type RateSeries,
  type ProdSalesPoint,
} from "@/lib/core/monthlyReport";

/* ── فرمت‌های نمایشی (فقط فرمت؛ محاسبه در lib/core) ─────────────────────── */

/** میلیون ریال → متن کوتاه فارسی (میلیارد تومان / همت). */
function fmtMR(v: number): string {
  const hemat = v / 10_000_000; // ۱ همت = 10^7 میلیون ریال
  if (Math.abs(hemat) >= 1) {
    const body = Math.abs(hemat) >= 100 ? Math.round(hemat).toString() : hemat.toFixed(1);
    return `${toPersianDigits(body).replace(".", "٫")} همت`;
  }
  const milT = v / 10_000; // میلیارد تومان
  return `${toPersianDigits(Math.round(milT).toLocaleString("en-US")).replace(/,/g, "٬")} میلیارد تومان`;
}

function fmtAxisMR(v: number): string {
  const hemat = v / 10_000_000;
  if (Math.abs(hemat) >= 1) return `${toPersianDigits(Math.round(hemat).toString())} همت`;
  return `${toPersianDigits(Math.round(v / 10_000).toLocaleString("en-US")).replace(/,/g, "٬")}`;
}

function fmtQty(v: number): string {
  return toPersianDigits(Math.round(v).toLocaleString("en-US")).replace(/,/g, "٬");
}

function faDigits(v: string | number): string {
  return toPersianDigits(String(v));
}

function ProductLedger({ reports }: { reports: CodalN30Data[] }) {
  const months = useMemo(() => dedupeByMonth(comparableMonthlyReports(reports)), [reports]);
  const periods = [...months.keys()].sort().reverse();
  const [selection, setSelection] = useState("");
  const period = months.has(selection) ? selection : periods[0];
  const report = months.get(period);
  if (!report) return null;
  const format = (value: number | null) => value === null || !Number.isFinite(value)
    ? "—" : value.toLocaleString("fa-IR", { maximumFractionDigits: 6 });
  return <section className="card p-4 sm:p-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">فروش به تفکیک محصول</h3>
      <label>ماه گزارش <select value={period} onChange={event => setSelection(event.target.value)}>
        {periods.map(key => <option key={key} value={key}>{faDigits(key)}</option>)}
      </select></label>
    </div>
    {report.products.length ? <div className="overflow-x-auto"><table className="w-full text-right text-sm">
      <thead><tr>{["محصول", "بازار", "واحد مقدار", "تولید", "مقدار فروش", "نرخ فروش (ریال بر واحد)", "مبلغ فروش (میلیون ریال)"].map(label =>
        <th key={label} className="whitespace-nowrap p-2">{label}</th>)}</tr></thead>
      <tbody>{report.products.map((product, index) => {
        const scoped = withKnownMonthlyQuantities({...report, products: [product]});
        const row = scoped.products[0];
        return <tr key={index} className="border-t">
          {[row.product_name, monthlyMarket(row), scoped.qty_unit ?? "—", format(row.production_qty),
            format(row.sales_qty), format(meaningfulRate(row)), format(row.sales_amount)].map((value, column) =>
              <td key={column} className="whitespace-nowrap p-2 tabular-nums">{value}</td>)}
        </tr>;
      })}</tbody>
    </table></div> : <p>ریز محصولات این ماه در دسترس نیست.</p>}
  </section>;
}

function SalesSummary({ reports, label }: { reports: CodalN30Data[]; label: string }) {
  const months = dedupeByMonth(comparableMonthlyReports(reports));
  const key = [...months.keys()].sort().at(-1);
  if (!key) return null;
  const report = months.get(key)!;
  const amount = report.period_total_amount;
  const end = Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1;
  const number = new Intl.NumberFormat("fa-IR", {maximumFractionDigits: 1});
  return <div dir="rtl" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border sm:grid-cols-5" style={{borderColor:"var(--line)", background:"var(--line)"}}>
    <div className="p-4" style={{background:"var(--navy)",color:"white"}}>
      <p className="text-xs">{label} · <bdi>{faDigits(key)}</bdi></p>
      <p className="mt-2 text-lg font-bold">{amount == null ? "—" : number.format(amount)}</p>
      <p className="text-xs">میلیون ریال</p>
    </div>
    <div className="p-4" style={{background:"var(--surface)"}}>
      <p className="text-xs">{label} تجمعی از ابتدای سال مالی</p>
      <p className="mt-2 text-lg font-bold">{report.fy_cumulative_amount == null ? "—" : number.format(report.fy_cumulative_amount)}</p>
      <p className="text-xs">میلیون ریال · طبق گزارش <bdi>{faDigits(report.period_end)}</bdi></p>
    </div>
    {[1, 6, 12].map(offset => {
      const i = end - offset;
      const base = Math.floor(i / 12) + "-" + String(i % 12 + 1).padStart(2, "0");
      const prior = months.get(base)?.period_total_amount;
      const delta = amount != null && prior != null && prior > 0 ? (amount / prior - 1) * 100 : null;
      return <div key={offset} className="p-4" style={{background:"var(--surface)"}}>
        <p className="text-xs">نسبت به {offset === 1 ? "ماه قبل" : offset === 6 ? "شش ماه قبل" : "ماه مشابه پارسال"}</p>
        <p className="mt-2 font-bold" style={{color:delta == null || delta === 0 ? "var(--text-2)" : delta > 0 ? "var(--success)" : "var(--danger)"}}>
          {delta == null ? "قابل محاسبه نیست" : number.format(Math.abs(delta)) + "٪ " + (delta > 0 ? "رشد" : delta < 0 ? "افت" : "تغییر")}
        </p>
        <p className="text-xs" style={{color:"var(--text-3)"}}><bdi>{faDigits(base)}</bdi> · {prior == null ? "مبلغ نامشخص" : number.format(prior) + " میلیون ریال"}</p>
      </div>;
    })}
  </div>;
}

/* ── اجزای مشترک کارت (هم‌خانوادهٔ FundamentalCharts) ───────────────────── */

function Narrative({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p
      className="mt-3 rounded-lg px-3 py-2 text-[13px] leading-6"
      style={{ background: "var(--surface-2)", color: "var(--text-2)", border: "1px solid var(--line)" }}
    >
      {toPersianDigits(text)}
    </p>
  );
}

function QCard({
  id,
  question,
  subtitle,
  children,
  narrative,
}: {
  id: string;
  question: string;
  subtitle?: string;
  children: React.ReactNode;
  narrative: string | null;
}) {
  return (
    <section id={id} className="card p-4 sm:p-5 scroll-mt-24">
      <header className="mb-3">
        <h3 className="text-[15px] font-bold" style={{ color: "var(--navy-ink)" }}>
          {question}
        </h3>
        {subtitle ? (
          <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
            {subtitle}
          </p>
        ) : null}
      </header>
      {children}
      <Narrative text={narrative} />
    </section>
  );
}

const tooltipStyle = {
  background: "var(--surface)",
  border: "1px solid var(--line)",
  borderRadius: 8,
  fontSize: 12,
  fontFamily: "inherit",
} as const;

/* ── چارت ۱: فروش ماهانه سال جاری در برابر سال قبل + خط میانگین ─────────── */

function MonthlyBars({ m, reports }: { m: MonthlySales; reports: CodalN30Data[] }) {
  const [windowMonths, setWindowMonths] = useState<0 | 12 | 24>(0);
  const months = useMemo(() => dedupeByMonth(comparableMonthlyReports(reports)), [reports]);
  const latest = [...months.keys()].sort().at(-1)!;
  const end = Number(latest.slice(0, 4)) * 12 + Number(latest.slice(5)) - 1;
  const data = windowMonths ? Array.from({length: windowMonths}, (_, i) => {
    const index = end - windowMonths + 1 + i;
    const key = Math.floor(index / 12) + "-" + String(index % 12 + 1).padStart(2, "0");
    return { label: faDigits(key), current: months.get(key)?.period_total_amount ?? null, prior: null };
  }) : m.currentMonths.map((cm, i) => ({
    label: cm.monthLabel,
    current: cm.amount,
    prior: m.priorMonths ? m.priorMonths[i].amount : null,
  }));
  return (
    <>
    <div role="group" aria-label="بازهٔ نمودار" className="mb-2 flex gap-2">
      {([0, 12, 24] as const).map(n => <button key={n} type="button" aria-pressed={windowMonths === n}
        onClick={() => setWindowMonths(n)} className="rounded-full border px-3 py-1 text-xs"
        style={windowMonths === n ? {background:"var(--navy)",color:"white"} : undefined}>
        {n ? faDigits(n) + " ماه" : "مقایسهٔ سالانه"}
      </button>)}
    </div>
    {windowMonths > 0 && <p className="mb-2 text-xs">تا {faDigits(latest)} · {faDigits(data.filter(row => row.current !== null).length)} از {faDigits(windowMonths)} ماه دارای مبلغ معتبر</p>}
    <div style={{ height: 280 }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--text-3)" }} interval="preserveStartEnd" />
          <YAxis
            tickFormatter={fmtAxisMR}
            tick={{ fontSize: 10, fill: "var(--text-3)" }}
            width={58}
            orientation="right"
          />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(v: unknown, name: unknown) => [v == null ? "—" : fmtMR(Number(v)), String(name)]}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {!windowMonths && m.priorMonths ? (
            <Bar dataKey="prior" name={`سال ${faDigits(m.priorFY ?? "")}`} fill="var(--line-strong)" radius={[3, 3, 0, 0]} />
          ) : null}
          <Bar dataKey="current" name={windowMonths ? monthlyMeasureLabel(m.measure) : `سال ${faDigits(m.currentFY)}`} fill="var(--navy)" radius={[3, 3, 0, 0]} />
          {!windowMonths && m.avgCurrent !== null ? (
            <ReferenceLine
              y={m.avgCurrent}
              stroke="var(--gold)"
              strokeDasharray="6 4"
              label={{ value: `میانگین ${faDigits(m.currentFY)}`, fontSize: 10, fill: "var(--text-2)", position: "insideTopLeft" }}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    </>
  );
}

/* ── چارت ۲: تجمیعی از ابتدای سال مالی، جاری در برابر قبل ──────────────── */

function CumulativeChart({ m }: { m: MonthlySales }) {
  const endMonth = Number(m.latestMonthKey?.slice(5)) || 12;
  const current = m.currentMonths.slice(0, endMonth);
  const data = current.map((point, i) => ({
    label: point.monthLabel, current: point.cumulative, prior: m.priorMonths?.[i].cumulative ?? null,
  }));
  const ytd = observedAverage(data.map(point => point.current));
  const trailing = observedAverage([
    ...(m.priorMonths ?? []).slice(endMonth).map(point => point.cumulative),
    ...data.map(point => point.current),
  ]);
  const benchmarks = [
    { label: "۱۲ ماه اخیر", ...trailing, months: 12, color: "var(--gold)", dash: "7 3" },
    { label: "از فروردین", ...ytd, months: endMonth, color: "var(--success)", dash: "2 3" },
  ];
  const priorYear = m.currentFY - 1;
  const exact = (value: number | null) => value === null ? "—" : value.toLocaleString("fa-IR", { maximumFractionDigits: 1 });
  return <>
    <div style={{ height: 260 }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
          <XAxis dataKey="label" interval="preserveStartEnd" tick={{ fontSize: 11 }} />
          <YAxis tickFormatter={fmtAxisMR} width={58} orientation="right" tick={{ fontSize: 10 }} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown, name: unknown) =>
            [v == null ? "—" : exact(Number(v)) + " میلیون ریال", String(name)]} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="current" name={`تجمیعی ${faDigits(m.currentFY)}`} fill="var(--navy)" />
          <Bar dataKey="prior" name={`تجمیعی ${faDigits(priorYear)}`} fill="var(--text-3)" />
          {benchmarks.map(b => b.mean !== null && <ReferenceLine key={b.label} y={b.mean}
            ifOverflow="extendDomain" stroke={b.color} strokeWidth={2} strokeDasharray={b.dash} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
    {benchmarks.map(b => <p key={b.label} className="text-xs"><span style={{color:b.color}}>━ </span>
      میانگین ارقام تجمیعی {b.label}: {exact(b.mean)} میلیون ریال · {faDigits(b.count)} از {faDigits(b.months)} ماه
    </p>)}
    <details className="mt-3"><summary className="cursor-pointer text-sm">مبلغ تجمیعی و تغییر سالانه به تفکیک ماه</summary>
      <div className="overflow-x-auto"><table className="w-full text-right text-sm"><caption>مبلغ به میلیون ریال</caption>
        <thead><tr>{["ماه", faDigits(m.currentFY), faDigits(priorYear), "تغییر سالانه"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{data.map(row => <tr key={row.label} className="border-t"><th scope="row" className="p-2">{row.label}</th>
          <td>{exact(row.current)}</td><td>{exact(row.prior)}</td>
          <td><bdi>{row.current !== null && row.prior !== null && row.prior > 0
            ? exact((row.current / row.prior - 1) * 100) + "٪" : "—"}</bdi></td></tr>)}</tbody>
      </table></div>
    </details>
  </>;
}

/* ── چارت ۳: روند نرخ فروش ۱–۳ محصول پرسهم (داخلی/صادراتی جدا) ─────────── */

function observedAverage(values: (number | null)[]) {
  const known = values.filter((v): v is number => v !== null);
  return { count: known.length, mean: known.length ? known.reduce((sum,v) => sum + v, 0) / known.length : null };
}

function hasRateUnit(point: RateSeries["points"][number], unit = point.rateUnit?.denominator): boolean {
  return typeof point.rate === "number" && Number.isFinite(point.rate)
    && typeof unit === "string" && unit.length > 0
    && point.rateUnit?.numerator === "ریال" && point.rateUnit.denominator === unit
    && point.quantityUnit === unit;
}

function RateComparison({ series, unit }: { series: RateSeries[]; unit: string }) {
  const [endChoice, setEnd] = useState("");
  const [baseChoice, setBase] = useState("");
  const periods = series[0].points.map(point => point.monthKey);
  const value = (item: RateSeries, key: string) => {
    const point = item.points.find(p => p.monthKey === key);
    return point && hasRateUnit(point, unit) ? point.rate : null;
  };
  const end = periods.includes(endChoice) ? endChoice : periods.at(-1)!;
  const earlier = periods.filter(key => key < end).reverse();
  const base = earlier.includes(baseChoice) ? baseChoice
    : earlier.find(key => series.some(item => value(item, end) !== null && value(item, key) !== null)) ?? earlier[0];
  const fmt = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
  return <div className="mt-3 space-y-2" dir="rtl">
    <div className="flex flex-wrap gap-3 text-sm">
      <label>ماه مبنا <select value={base ?? ""} disabled={!earlier.length} onChange={e => setBase(e.target.value)}>
        {earlier.map(key => <option key={key} value={key}>{faDigits(key)}</option>)}</select></label>
      <label>ماه مقایسه <select value={end} onChange={e => setEnd(e.target.value)}>
        {periods.map(key => <option key={key} value={key}>{faDigits(key)}</option>)}</select></label>
    </div>
    <div className="overflow-x-auto"><table className="w-full text-right text-sm">
      <caption className="text-right">مقایسهٔ نرخ فروش · ریال به ازای {unit}</caption>
      <thead><tr>{["محصول و بازار", faDigits(base ?? "—"), faDigits(end), "تغییر نرخ"].map((label,i)=><th className="p-2" key={i}>{label}</th>)}</tr></thead>
      <tbody>{series.map(item => {
        const before = base ? value(item, base) : null, after = value(item, end);
        const change = before !== null && before > 0 && after !== null ? (after/before-1)*100 : null;
        return <tr key={item.label} className="border-t"><th scope="row" className="p-2">{item.label}</th>
          {[before,after].map((v,i)=><td className="p-2 tabular-nums" key={i}>{v === null ? "فاقد نرخ مستند" : fmt.format(v)}</td>)}
          <td className="p-2">{change === null ? "—" : fmt.format(Math.abs(change))+"٪ "+(change>0?"رشد":change<0?"افت":"تغییر")}</td></tr>;
      })}</tbody>
    </table></div>
  </div>;
}

function RateChart({ m }: { m: MonthlySales }) {
  const units = [...new Set(m.rateSeries.flatMap(series => series.points
    .filter(point => hasRateUnit(point)).map(point => point.rateUnit!.denominator)))];
  const unverified = m.rateSeries.some(series => series.points.some(point => point.rate !== null && !hasRateUnit(point)));
  return (
    <div className="space-y-4">
      {units.length === 0 ? <p role="status">نرخ فروش با واحد معتبر موجود نیست؛ واحد نامعلوم یا دادهٔ مفقود صفر نشده است.</p> : null}
      {units.map(unit => {
        const series = m.rateSeries.map((value, index) => ({ value, index }))
          .filter(({ value }) => value.points.some(point => hasRateUnit(point, unit)));
        const unitLabel = `ریال به ازای ${unit}`;
        const maximum = Math.max(...series.flatMap(({value}) => value.points
          .filter(point => hasRateUnit(point, unit)).map(point => point.rate!)));
        return <div key={unit} role="group" aria-label={`نرخ فروش — ${unitLabel}`}>
          <p className="mb-2 text-xs">واحد نرخ: {unitLabel}</p>
          {series.map(({value, index}) => {
            const key = `s${index}`;
            const rates = new Map(value.points.filter(point => hasRateUnit(point, unit))
              .map(point => [point.monthKey, point.rate]));
            const end = value.points[value.points.length - 1].monthKey;
            const [year, month] = end.split("-").map(Number);
            const monthKey = (y: number, n: number) => y + "-" + String(n).padStart(2, "0");
            const data = Array.from({ length: month }, (_, i) => ({
              label: JALALI_MONTHS[i], monthKey: monthKey(year, i+1),
              [key]: rates.get(monthKey(year, i+1)) ?? null,
              prior: rates.get(monthKey(year-1, i+1)) ?? null,
            }));
            const trailing = observedAverage(Array.from({length:12}, (_, i) => {
              const serial = year * 12 + month - 1 - i;
              return rates.get(monthKey(Math.floor(serial / 12), serial % 12 + 1)) ?? null;
            }));
            const ytd = observedAverage(data.map(row => row[key] as number | null));
            const format = (n: number) => n.toLocaleString("fa-IR", { maximumFractionDigits: 0 });
            const comparison = (base: number | null, current: number | null) =>
              base !== null && base > 0 && current !== null
                ? ((current/base - 1)*100).toLocaleString("fa-IR", {maximumFractionDigits:1,signDisplay:"exceptZero"}) + "٪" : "—";
            const latest = rates.get(end) ?? null;
            const priorMonth = (month === 1 ? rates.get(monthKey(year-1,12)) : rates.get(monthKey(year,month-1))) ?? null;
            return <details key={value.label} name="monthly-product-rate" open={index === m.rateSeries.findIndex(s => s.points.some(p => hasRateUnit(p))) && unit === value.points.filter(p => hasRateUnit(p)).at(-1)?.quantityUnit} className="border-t py-3">
              <summary className="cursor-pointer font-bold">{value.label} · {unitLabel}</summary>
              <p className="mt-2 text-sm">{faDigits(end)} · تغییر نسبت به ماه قبل <bdi>{comparison(priorMonth,latest)}</bdi> · نسبت به ماه مشابه پارسال <bdi>{comparison(data[month-1].prior,latest)}</bdi></p>
              <p className="text-xs">ستون سرمه‌ای: {faDigits(year)} · ستون خاکستری: {faDigits(year-1)}</p>
              <div style={{ height: 215 }} dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                    <XAxis dataKey="label" interval="preserveStartEnd" minTickGap={10} tick={{ fontSize: 10 }} />
                    <YAxis domain={[0, maximum || 1]} tickCount={3} tickFormatter={format} width={67} tick={{ fontSize: 10 }} orientation="right" />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown, name: unknown) => [
                      v == null ? "—" : format(Number(v)) + " " + unitLabel, String(name)]} />
                    <Bar key={value.label} dataKey={key} name={value.label + " · " + faDigits(year)} fill="var(--navy)" />
                    <Bar dataKey="prior" name={value.label + " · " + faDigits(year-1)} fill="var(--text-3)" />
                    {trailing.mean !== null && <ReferenceLine y={trailing.mean} stroke="var(--gold)" strokeWidth={2} strokeDasharray="7 3" />}
                    {ytd.mean !== null && <ReferenceLine y={ytd.mean} stroke="var(--success)" strokeWidth={2} strokeDasharray="2 3" />}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs"><span style={{color:"var(--gold)"}}>━</span> میانگین ۱۲ ماه اخیر: {trailing.mean === null ? "—" : format(trailing.mean)} · {faDigits(trailing.count)} از ۱۲ ماه</p>
              <p className="text-xs"><span style={{color:"var(--success)"}}>┄</span> میانگین از فروردین: {ytd.mean === null ? "—" : format(ytd.mean)} · {faDigits(ytd.count)} از {faDigits(month)} ماه</p>
            </details>;
          })}
          <RateComparison series={series.map(({value}) => value)} unit={unit} />
        </div>;
      })}
      {unverified ? <p role="status" className="text-[12px]" style={{ color: "var(--text-3)" }}>نرخ‌های با واحد نامعلوم رسم نشده‌اند؛ واحدهای متفاوت در نمودارهای جدا نمایش داده می‌شوند و فاصله‌ها به هم وصل نمی‌شوند.</p> : null}
    </div>
  );
}

/* ── چارت ۴: ترکیب فروش آخرین ماه (نوار انباشته + فهرست سهم‌ها) ─────────── */

const MIX_COLORS = [
  "var(--navy)",
  "var(--gold)",
  "var(--success)",
  "var(--danger)",
  "var(--line-strong)",
  "var(--text-3)",
  "var(--line)",
] as const;

function MixChart({ m }: { m: MonthlySales }) {
  const smallPositiveExportShare = m.latestExportSharePct === 0 && m.latestExportAmount !== null && m.latestExportAmount > 0;
  const total = m.latestMix.reduce((a, x) => a + x.amount, 0);
  return (
    <div>
      {/* نوار انباشتهٔ سهم محصولات */}
      <div
        className="flex h-8 w-full overflow-hidden rounded-md"
        dir="ltr"
        role="img"
        aria-label="سهم محصولات از فروش آخرین ماه"
      >
        {m.latestMix.map((x, i) => (
          <div
            key={x.name + (x.market ?? "") + i}
            style={{
              width: `${total > 0 ? (x.amount / total) * 100 : 0}%`,
              background: MIX_COLORS[i % MIX_COLORS.length],
            }}
            title={`${x.name} — ${x.sharePct !== null ? `٪${x.sharePct}` : ""}`}
          />
        ))}
      </div>
      <ul className="mt-3 space-y-1.5">
        {m.latestMix.map((x, i) => (
          <li key={x.name + (x.market ?? "") + i + "l"} className="flex items-center justify-between gap-2 text-[13px]">
            <span className="flex items-center gap-2" style={{ color: "var(--text-2)" }}>
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ background: MIX_COLORS[i % MIX_COLORS.length] }}
                aria-hidden
              />
              {x.name}
              {x.market ? (
                <span className="text-[11px]" style={{ color: "var(--text-3)" }}>
                  ({x.market === "نامشخص" ? "تفکیک نامعلوم" : x.market})
                </span>
              ) : null}
            </span>
            <span className="tabular-nums" style={{ color: "var(--navy-ink)" }}>
              {x.sharePct !== null ? `٪${faDigits(String(x.sharePct)).replace(".", "٫")}` : "—"}
              <span className="mr-2 text-[11px]" style={{ color: "var(--text-3)" }}>
                {fmtMR(x.amount)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {m.latestDomesticAmount !== null && m.latestExportAmount !== null ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-[12px]"
          style={{ background: "var(--surface-2)", color: "var(--text-2)" }}
        >
          <span>
            داخلی: <b style={{ color: "var(--navy-ink)" }}>{fmtMR(m.latestDomesticAmount)}</b>
          </span>
          <span>
            صادراتی: <b style={{ color: "var(--navy-ink)" }}>{fmtMR(m.latestExportAmount)}</b>
          </span>
          {m.latestExportSharePct !== null ? (
            <span>
              سهم صادرات: <b style={{ color: "var(--navy-ink)" }}>{smallPositiveExportShare ? `کمتر از ${faDigits("0.1").replace(".", "٫")}٪` : `٪${faDigits(String(m.latestExportSharePct)).replace(".", "٫")}`}</b>
            </span>
          ) : null}
        </div>
      ) : m.marketUnavailableReason ? (
        <p className="mt-3 text-[12px]" style={{ color: "var(--text-3)" }}>
          {m.marketUnavailableReason === "unverified-market" ? "تفکیک بازار تأیید نشده" : m.marketUnavailableReason === "signed-market-adjustment" ? "محاسبهٔ سهم با مبلغ اصلاحی/منفی در روش فعلی پشتیبانی نمی‌شود" : "پوشش مبلغ ردیف‌های بازار کامل نیست"}؛ سهم صادرات نامعلوم است.
        </p>
      ) : null}
    </div>
  );
}

/* ── چارت ۵: تولید در برابر فروش محصول اصلی ─────────────────────────────── */

function hasQuantityUnit(point: ProdSalesPoint, unit = point.quantityUnit): boolean {
  return typeof unit === "string" && unit.length > 0 && point.quantityUnit === unit
    && point.unavailableReason === null
    && typeof point.production === "number" && Number.isFinite(point.production)
    && typeof point.sales === "number" && Number.isFinite(point.sales);
}

function ProdSalesChart({ points, label }: { points: ProdSalesPoint[]; label?: string }) {
  const units = [...new Set(points.filter(point => hasQuantityUnit(point)).map(point => point.quantityUnit!))];
  if (units.length === 0) {
    return <p role="status">{label ? `${label}: ` : ""}مقدار قابل‌مقایسهٔ تولید و فروش موجود نیست؛ دادهٔ مفقود یا واحد نامعلوم صفر نشده است.</p>;
  }
  return (
    <div className="space-y-4">
      {label ? <p className="text-[13px] font-bold">{label}</p> : null}
      {units.map(unit => <div key={unit} role="group" aria-label={`${label ?? "تولید و فروش"} — ${unit}`}>
        <p className="mb-2 text-[12px]" style={{ color: "var(--text-3)" }}>واحد مقدار: {unit}</p>
        <div style={{ height: 280 }} dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points.map(point => ({
              ...point,
              production: hasQuantityUnit(point, unit) ? point.production : null,
              sales: hasQuantityUnit(point, unit) ? point.sales : null,
            }))} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" />
              <XAxis dataKey="monthKey" tickFormatter={faDigits} minTickGap={18} tick={{ fontSize: 11, fill: "var(--text-3)" }} interval="preserveStartEnd" />
              <YAxis
                tickFormatter={(v: number) => fmtQty(v)}
                tick={{ fontSize: 10, fill: "var(--text-3)" }}
                width={64}
                orientation="right"
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={value => faDigits(String(value))}
                formatter={(v: unknown, name: unknown) => [v == null ? "—" : `${fmtQty(Number(v))} ${unit}`, String(name)]}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="production" name="مقدار تولید" fill="var(--line-strong)" radius={[3, 3, 0, 0]} />
              <Bar dataKey="sales" name="مقدار فروش" fill="var(--navy)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>)}
      {points.some(point => !hasQuantityUnit(point)) ? <p role="status" className="text-[12px]" style={{ color: "var(--text-3)" }}>ماه فاقد مقدار کامل یا واحد معتبر خالی می‌ماند؛ واحدهای متفاوت در نمودارهای جدا نمایش داده می‌شوند.</p> : null}
    </div>
  );
}

/* ── بخش اصلی ────────────────────────────────────────────────────────────── */

export default function MonthlySalesCharts({
  reports,
  productReports = reports,
  sourceTitle,
  sourceUrl,
}: {
  reports: CodalN30Data[];
  productReports?: CodalN30Data[];
  sourceTitle: string;
  sourceUrl: string | null;
}) {
  const [quantityProduct, setQuantityProduct] = useState("");
  const quantityProducts = useMemo(() => [...new Set(comparableMonthlyReports(reports).flatMap(r => r.products.filter(p => p.product_name && p.sales_amount != null).map(p => p.product_name)))].sort((a,b) => a.localeCompare(b,"fa")), [reports]);
  const [rateProduct, setRateProduct] = useState("");
  const rateProducts = useMemo(() => [...new Set(comparableMonthlyReports(reports).flatMap(r =>
    r.products.filter(p => p.product_name && p.sales_amount != null && meaningfulRate(p) !== null && ["داخلی","صادراتی"].includes(monthlyMarket(p)))
      .map(p => p.product_name)))].sort((a,b) => a.localeCompare(b,"fa")), [reports]);
  const selectedProduct = rateProducts.includes(rateProduct) ? rateProduct : "";
  const m = useMemo(() => buildMonthlySales(reports, selectedProduct, quantityProduct), [reports, selectedProduct, quantityProduct]);
  if (!m) return null;
  const measureLabel = monthlyMeasureLabel(m.measure);
  const firstRate = m.rateSeries[0];
  const rateNarrative = firstRate?.rateUnit && firstRate.points.every(point => point.rate === null || hasRateUnit(point, firstRate.rateUnit!.denominator))
    ? narrativeRate(m) : null;
  const lastQuantity = m.prodVsSales[m.prodVsSales.length - 1];
  const quantityNarrative = !m.quantitySeries?.length && lastQuantity && hasQuantityUnit(lastQuantity) ? narrativeProdVsSales(m) : null;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[18px] font-extrabold" style={{ color: "var(--heading)" }}>
            {measureLabel} ماهانه
          </h2>
          <p className="mt-1 text-[12px]" style={{ color: "var(--text-3)" }}>
            {toPersianDigits(String(m.reportCount))} گزارش فعالیت ماهانه (ن-۳۰) کدال · واحد مبالغ: میلیون ریال (نمایش: میلیارد تومان/همت)
            {sourceUrl ? (
              <>
                {" · "}
                <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--navy-ink)" }}>
                  {sourceTitle}
                </a>
              </>
            ) : null}
          </p>
        </div>
      </header>

      <SalesSummary reports={reports} label={measureLabel} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <QCard
          id="q-monthly-sales"
          question={`${measureLabel} ماهانه چطور حرکت می‌کند؟`}
          subtitle={`${measureLabel} ماهانهٔ سال ${faDigits(m.currentFY)}${m.priorFY ? ` در کنار سال ${faDigits(m.priorFY)}` : ""} · خط طلایی: میانگین ${faDigits(m.currentMonths.filter(month => month.amount !== null).length)} ماه دارای مبلغ معتبر · ماه بدون مبلغ معتبر خالی است`}
          narrative={narrativeMonthlyVsAvg(m)}
        >
          <MonthlyBars m={m} reports={reports} />
        </QCard>

        <QCard
          id="q-cumulative"
          question="از ابتدای سال مالی کجاییم؟"
          subtitle={`هر ستون، ${measureLabel} از ابتدای سال مالی شرکت تا پایان ماه است؛ مبلغ از گزارش همان ماه خوانده شده است. دو ستون، ماه هم‌نام امسال و پارسال را مقایسه می‌کنند.`}
          narrative={narrativeCumulative(m)}
        >
          <CumulativeChart m={m} />
        </QCard>

        {m.rateSeries.length > 0 ? (
          <QCard
            id="q-rate-trend"
            question="نرخ فروش چه روندی دارد؟"
            subtitle="برای هر ماه، نرخ امسال و پارسال کنار هم آمده‌اند. میانگین‌ها بر پایهٔ نرخ ماه‌های مستند همان محصول، بازار و واحد محاسبه می‌شوند. جای خالی یعنی نرخ موجود نیست."
            narrative={rateNarrative}
          >
            <label className="mb-3 block text-sm">محصول برای مقایسه <select value={selectedProduct} onChange={e => setRateProduct(e.target.value)}>
              <option value="">محصولات پرفروش</option>
              {rateProducts.map(product => <option key={product} value={product}>{product}</option>)}
            </select></label>
            <RateChart m={m} />
          </QCard>
        ) : null}

        {m.latestMix.length > 0 ? (
          <QCard
            id="q-sales-mix"
            question="چه می‌فروشد؟"
            subtitle={`ترکیب فروش ${m.latestMonthLabel ?? ""} (آخرین ماه دارای گزارش) — سهم محصولات و داخلی/صادراتی`}
            narrative={narrativeMix(m)}
          >
            <MixChart m={m} />
          </QCard>
        ) : null}

        {m.prodVsSales.length > 0 && m.mainProductName ? (
          <QCard
            id="q-prod-vs-sales"
            question="تولید و فروش هم‌خوان‌اند؟"
            subtitle={m.quantitySeries?.length
              ? `مقدار کالای «${m.mainProductName}» به تفکیک بازار؛ خدمات در این نمودار نیست. مقدار هر بخش پیش از تعدیلات تخصیص‌نیافته نمایش داده می‌شود. هر نمودار فقط کالای همان بازار است؛ ماه فاقد شاهد کامل خالی می‌ماند و صفر گزارش‌شده حفظ می‌شود`
              : `مقدار تولید و فروش «${m.mainProductName}» — ماه فاقد گزارش یا مقدار کامل روی محور خالی است؛ صفر گزارش‌شده حفظ می‌شود`}
            narrative={quantityNarrative}
          >
            <label className="mb-3 block text-sm">محصول برای مقایسهٔ تولید و فروش <select value={m.mainProductName} onChange={e => setQuantityProduct(e.target.value)}>
              {quantityProducts.map(name => <option key={name} value={name}>{name}</option>)}
            </select></label>
            {m.quantitySeries?.length ? <div className="space-y-6">{m.quantitySeries.map(series => (
              <ProdSalesChart key={series.market} points={series.points} label={series.label} />
            ))}</div> : <ProdSalesChart points={m.prodVsSales} />}
          </QCard>
        ) : null}
      </div>
      {m.measure === "sales" && <ProductHistory reports={productReports} />}
      {m.measure === "sales" && <ProductLedger reports={productReports} />}
    </div>
  );
}
