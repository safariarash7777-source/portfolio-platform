"use client";

import { useEffect, useState } from "react";
import HistoryChart, { type HistoryPoint } from "@/components/terminal/HistoryChart";

export default function HistoryRecovery({ symbol, children }: { symbol: string; children: React.ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [points, setPoints] = useState<HistoryPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(`/api/data/${encodeURIComponent(symbol)}/chart`, { signal: controller.signal });
        if (!response.ok) throw new Error("history_unavailable");
        const data: HistoryPoint[] = await response.json();
        if (!controller.signal.aborted) setPoints(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void read();
    return () => controller.abort();
  }, [symbol, attempt]);
  if (points?.length) return <HistoryChart points={points} />;
  if (points) return <p>برای این نماد تاریخچه‌ای ثبت نشده است.</p>;
  if (!failed) return <p role="status">{children} در حال دریافت دوباره…</p>;
  return <><p role="status">{children}</p><button type="button" className="btn btn-outline" onClick={() => {
    setFailed(false);
    setAttempt(value => value + 1);
  }}>تلاش دوباره برای دریافت نمودار</button></>;
}
