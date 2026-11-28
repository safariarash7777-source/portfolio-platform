"use client";
// نمودار قیمت + خالص ورود پول حقیقی برای ترمینال تحلیلگر.
// دادهٔ سری از سرور به‌صورت prop می‌آید (بدون fetch کلاینتی).
import { useEffect, useRef, useState } from "react";
import type { IChartApi, UTCTimestamp } from "lightweight-charts";

export interface HistoryPoint {
  time: number; // epoch seconds
  close: number | null;
  netFlow: number | null; // خالص ورود پول حقیقی (ریال)
}

function HistoryPreview({ points, field }: { points: HistoryPoint[]; field: "close" | "netFlow" }) {
  const values = points.map((point) => point[field]);
  const observed = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (!observed.length) return <p className="p-4 text-sm">دادهٔ قابل‌رسم در دسترس نیست.</p>;
  const flow = field === "netFlow";
  const min = Math.min(...observed, ...(flow ? [0] : []));
  const max = Math.max(...observed, ...(flow ? [0] : []));
  const x = (index: number) => 12 + 576 * index / Math.max(1, points.length - 1);
  const y = (value: number) => max === min ? 60 : 108 - 96 * (value - min) / (max - min);
  const coordinates = values.map((value, index) =>
    value != null && Number.isFinite(value) ? [x(index), y(value)] : null);
  const path = coordinates.map((point, index) =>
    point ? `${coordinates[index - 1] ? "L" : "M"}${point.join(",")}` : "").join(" ");
  return (
    <svg aria-hidden="true" viewBox="0 0 600 120" preserveAspectRatio="none" className="h-full w-full">
      {flow ? coordinates.map((point, index) => point && (
        <line key={index} x1={point[0]} x2={point[0]} y1={y(0)} y2={point[1]}
          stroke={(values[index] ?? 0) < 0 ? "var(--danger)" : "var(--success)"} strokeWidth="2" />
      )) : <>
        <path d={path} fill="none" stroke="var(--navy)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {coordinates.map((point, index) => point && !coordinates[index - 1] && !coordinates[index + 1] &&
          <circle key={index} cx={point[0]} cy={point[1]} r="2" fill="var(--navy)" />)}
      </>}
    </svg>
  );
}

// استثنای مستند C4: lightweight-charts روی canvas رنگ می‌کشد و CSS var را نمی‌فهمد؛
// این تابع مقدارِ خودِ توکن را در زمان اجرا می‌خواند و hex صرفاً fallback هم‌ارزش همان توکن است.
function palette() {
  const cs =
    typeof document !== "undefined" ? getComputedStyle(document.documentElement) : null;
  const v = (name: string, fallback: string) =>
    cs?.getPropertyValue(name).trim() || fallback;
  return {
    bg: v("--surface", "#FFFFFF"),
    text: v("--text-2", "#334155"),
    line: v("--line", "#E5E3DC"),
    navy: v("--navy", "#1E3A8A"),
    up: v("--success", "#15803D"),
    down: v("--danger", "#B91C1C"),
  };
}

export default function HistoryChart({ points }: { points: HistoryPoint[] }) {
  const priceRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const [interactivePoints, setInteractivePoints] = useState<HistoryPoint[] | null>(null);

  useEffect(() => {
    if (!priceRef.current || !flowRef.current || points.length === 0) return;
    const priceHost = priceRef.current;
    const flowHost = flowRef.current;
    const charts: IChartApi[] = [];
    let cancelled = false;
    const removeCharts = () => charts.splice(0).forEach((chart) => chart.remove());
    void import("lightweight-charts").then(({ createChart, AreaSeries, HistogramSeries }) => {
      if (cancelled) return;
      const p = palette();


      const common = {
        layout: { background: { color: p.bg }, textColor: p.text },
        grid: {
          vertLines: { color: p.line },
          horzLines: { color: p.line },
        },
        rightPriceScale: { borderColor: p.line },
        timeScale: { borderColor: p.line },
        autoSize: true,
      } as const;

      const priceChart = createChart(priceHost, { ...common, height: 320 });
      charts.push(priceChart);
      const priceSeries = priceChart.addSeries(AreaSeries, {
        lineColor: p.navy,
        topColor: `${p.navy}33`,
        bottomColor: `${p.navy}05`,
        lineWidth: 2,
        priceFormat: { type: "price", precision: 0, minMove: 1 },
      });
      priceSeries.setData(
        points
          .filter((d) => d.close != null)
          .map((d) => ({ time: d.time as UTCTimestamp, value: d.close as number }))
      );
      priceChart.timeScale().fitContent();

      const flowChart = createChart(flowHost, { ...common, height: 160 });
      charts.push(flowChart);
      const flowSeries = flowChart.addSeries(HistogramSeries, {
        priceFormat: { type: "volume" },
      });
      flowSeries.setData(
        points
          .filter((d) => d.netFlow != null)
          .map((d) => ({
            time: d.time as UTCTimestamp,
            value: (d.netFlow as number) / 1e9, // میلیارد ریال
            color: (d.netFlow as number) >= 0 ? p.up : p.down,
          }))
      );
      flowChart.timeScale().fitContent();
      setInteractivePoints(points);
    }).catch(removeCharts);
    return () => {
      cancelled = true;
      removeCharts();
    };
  }, [points]);

  if (points.length === 0) {
    return (
      <div
        className="card flex h-40 items-center justify-center text-[13px]"
        style={{ color: "var(--text-3)" }}
      >
        تاریخچه‌ای برای این نماد ثبت نشده است.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card p-3">
        <p className="mb-2 text-[12px] font-bold" style={{ color: "var(--text-2)" }}>
          قیمت پایانی (ریال)
        </p>
        <div className="relative h-80">
          <div ref={priceRef} className="h-full w-full" />
          {(interactivePoints !== points || !points.some(day => Number.isFinite(day.close))) &&
            <div className="absolute inset-0" style={{ background: "var(--surface)" }}><HistoryPreview points={points} field="close" /></div>}
        </div>
      </div>
      <div className="card p-3">
        <p className="mb-2 text-[12px] font-bold" style={{ color: "var(--text-2)" }}>
          خالص ورود پول حقیقی (میلیارد ریال در روز)
        </p>
        <div className="relative h-40">
          <div ref={flowRef} className="h-full w-full" />
          {(interactivePoints !== points || !points.some(day => Number.isFinite(day.netFlow))) &&
            <div className="absolute inset-0" style={{ background: "var(--surface)" }}><HistoryPreview points={points} field="netFlow" /></div>}
        </div>
      </div>
    </div>
  );
}
