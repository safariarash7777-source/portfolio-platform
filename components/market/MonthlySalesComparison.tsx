"use client";

import { useCallback, useState } from "react";
import { useSalesRead } from "./useSalesRead";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SalesReadNotice } from "./SalesReadNotice";
import { toPersianDigits } from "@/lib/format";
import type { MonthlySalesScreen } from "@/lib/fundamental/monthly-sales-screen";

type Point = NonNullable<MonthlySalesScreen["rows"][number]["current"]>;
type History = { symbol: string; points: Point[]; checkedAt?: string; readState?: "fresh" | "retained" };
const number = new Intl.NumberFormat("fa-IR", {maximumFractionDigits: 3});

export function alignMonths(period: string, histories: History[]) {
  const [year, month] = period.split("-").map(Number);
  const end = year * 12 + month - 1;
  return Array.from({ length: 12 }, (_, index) => {
    const key = end - 11 + index;
    const label = `${Math.floor(key / 12)}-${String(key % 12 + 1).padStart(2, "0")}`;
    const values = histories.map(history => {
      const matches = history.points.filter(p => p.period === label);
      return matches.length === 1 && matches[0].unit === "میلیون ریال" ? matches[0] : null;
    });
    return {label, values, first: values[0]?.amount ?? null, second: values[1]?.amount ?? null};
  });
}

export default function MonthlySalesComparison({ symbols, period }: { symbols: string[]; period: string }) {
  const [picked, setPicked] = useState<{period: string; symbol: string} | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    const data = await Promise.allSettled(symbols.map(async symbol => {
      const query = new URLSearchParams({ symbol, period });
      const response = await fetch("/api/screener/monthly-sales?" + query, { signal, cache: "no-store" });
      const binding = response.headers.get("X-Monthly-History-Binding");
      const direct = async () => {
        const { readBrowserSymbolHistory } = await import("@/lib/fundamental/monthly-history.browser");
        return readBrowserSymbolHistory(symbol,period,binding,signal);
      };
      if (!response.ok) {
        if (response.status === 503 && binding) return direct();
        throw new Error("دریافت تاریخچه ممکن نشد.");
      }
      const history: History = await response.json();
      if (history.symbol !== symbol || !Array.isArray(history.points)) throw new Error("تاریخچهٔ نماد قابل تأیید نیست.");
      if (history.readState === "retained" && binding) {
        try { return await direct(); } catch { signal.throwIfAborted(); }
      }
      return history;
    }));
    const histories = data.map(item => {
      if (item.status === "rejected") throw item.reason;
      return item.value;
    });
    return {data: histories, clocks: histories.map(h => h.checkedAt)};
  }, [symbols, period]);
  const { data: histories, error, retry } = useSalesRead(load);
  const warning = error && <p role="alert">{error} {histories && "آخرین نتیجهٔ کامل نمایش داده شده است."} <button className="underline" onClick={retry}>تلاش دوباره</button></p>;
  if (!histories && warning) return warning;
  if (!histories) return <p role="status">در حال دریافت تاریخچهٔ فروش…</p>;
  const data = alignMonths(period, histories);
  function pickPoint(index: number, series: number) {
    const month = data[index];
    if (month?.values[series]) setPicked({period: month.label, symbol: symbols[series]});
  }
  const point = picked ? data.find(month => month.label === picked.period)?.values[symbols.indexOf(picked.symbol)] : null;
  return <section aria-label="مقایسه فروش ماهانه" className="card space-y-3 p-4">
    {warning}
    <h2 className="text-lg font-bold">{symbols.join(" و ")} · فروش ماهانه</h2>
    {histories.map(h => <SalesReadNotice key={h.symbol} label={"تاریخچهٔ " + h.symbol} readState={h.readState} checkedAt={h.checkedAt}/>)}
    <p className="text-sm">۱۲ ماه منتهی به {toPersianDigits(period)} · میلیون ریال</p>
    <div dir="ltr" className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{left: 20, right: 8}}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--line)"/>
          <XAxis dataKey="label" tickFormatter={toPersianDigits} tick={{fontSize: 10}}/>
          <YAxis tickFormatter={v => new Intl.NumberFormat("fa-IR",{notation:"compact"}).format(v)} tick={{fontSize: 10}}/>
          <Tooltip labelFormatter={v => toPersianDigits(String(v))} formatter={v => number.format(Number(v)) + " میلیون ریال"}/>
          <Legend />
          <Bar cursor="pointer" onClick={(_, index) => pickPoint(index, 0)} dataKey="first" name={symbols[0]} fill="var(--navy-ink)" isAnimationActive={false}/>
          {symbols.length === 2 && <Bar cursor="pointer" onClick={(_, index) => pickPoint(index, 1)} dataKey="second" name={symbols[1]} fill="var(--gold)" isAnimationActive={false}/>}
        </BarChart>
      </ResponsiveContainer>
    </div>
    {point && picked && <div role="status" className="rounded-lg border border-[var(--line)] p-3 text-sm">
      <strong>{picked.symbol}</strong> · {toPersianDigits(point.period)} · {number.format(point.amount)} {point.unit}
      {" · "}<a href={point.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">سند رسمی کدال{point.amendment ? " (اصلاحیه)" : ""}</a>
    </div>}
    <details><summary className="cursor-pointer py-2 underline">مبلغ و سند هر ماه</summary>
      <table className="w-full text-start text-sm"><thead><tr><th scope="col">ماه</th>{symbols.map(s => <th scope="col" key={s}>{s}</th>)}</tr></thead>
        <tbody>{data.map(month => <tr key={month.label}><th scope="row">{toPersianDigits(month.label)}</th>
          {month.values.map((p, index) => <td className="p-1 text-center" key={symbols[index]}>{p ? <a className="underline" href={p.sourceUrl} target="_blank" rel="noopener noreferrer">{number.format(p.amount)}</a> : "فاقد دادهٔ قابل مقایسه"}</td>)}
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}
