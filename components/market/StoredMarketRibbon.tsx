"use client";

import { useEffect, useState } from "react";
import { browserPollEnvironment, startVisiblePoll } from "@/lib/visible-poll";
import type { readStoredHeadlines } from "@/lib/stored-headlines";

type Snapshot = Awaited<ReturnType<typeof readStoredHeadlines>>;
const labels = {
  "index-total": "شاخص کل",
  "index-equal": "شاخص هم‌وزن",
  usd: "دلار آزاد",
  gold18: "طلای ۱۸ عیار",
};
const price = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
const sourceClock = (seconds: boolean) => new Intl.DateTimeFormat("fa-IR", {
  timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hourCycle: "h23",
});

export default function StoredMarketRibbon({ initial }: { initial: Snapshot | null }) {
  const [result, setResult] = useState(initial);
  const [readFailed, setReadFailed] = useState(!initial);
  useEffect(() => startVisiblePoll(async (signal) => {
    try {
      const response = await fetch("/api/market/headline", { signal, cache: "no-store" });
      if (!response.ok) throw new Error("stored read failed");
      const next: Snapshot = await response.json();
      if (!Array.isArray(next.metrics) || !Number.isFinite(next.readAt)) throw new Error("invalid stored response");
      if (signal.aborted) return;
      setResult((previous) => previous && (previous.receivedAt ?? 0) > (next.receivedAt ?? 0) ? previous : next);
      setReadFailed(false);
    } catch {
      if (!signal.aborted) setReadFailed(true);
    }
  }, browserPollEnvironment(), 60_000, true), []);
  return (
    <section aria-label="سنجه‌های اصلی بازار" dir="rtl" className="my-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {Object.entries(labels).map(([key, label]) => {
        const row = result?.metrics.find((item) => item.key === key);
        const value = row?.value;
        const sourceAt = row?.sourceAt;
        const present = typeof value === "number" && Number.isFinite(value);
        const status = !present ? (readFailed ? "خواندن داده بازار ناموفق بود" : "مقدار معتبر در منبع موجود نیست")
          : readFailed || row?.state !== "ready" ? "آخرین مقدار معتبر" : "آخرین نرخ منبع";
        return (
          <article key={key} data-headline-key={key} data-source-at={sourceAt ?? undefined}
            className="min-w-0 rounded-xl border p-3" style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
            <h2 className="text-sm">{label}</h2>
            <p className="my-1 font-bold tabular-nums" data-value={present ? value : undefined}>
              {present ? <><bdi dir="ltr">{price.format(value)}</bdi>{row?.unit === "toman" && " تومان"}</> : "—"}
            </p>
            <p className="text-xs leading-5">{status}</p>
            {typeof sourceAt === "number" && Number.isFinite(sourceAt)
              ? <time className="text-xs" dateTime={new Date(sourceAt).toISOString()}>{sourceClock((row?.sourceTime?.split(":").length ?? 0) >= 3).format(sourceAt)}</time>
              : present && <small>زمان منبع نامشخص است</small>}
          </article>
        );
      })}
    </section>
  );
}
