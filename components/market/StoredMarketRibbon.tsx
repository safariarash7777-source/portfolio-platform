"use client";

import { useEffect, useState } from "react";
import { browserPollEnvironment, startVisiblePoll } from "@/lib/visible-poll";
import { atDisplay, encodeRibbon, pollHeadline, reconcileHeadline } from "@/lib/headline-poll";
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
  const [result, setResult] = useState(() => initial ? atDisplay(initial) : null);
  useEffect(() => {
    const recheck = () => setResult(s => s ? atDisplay(s) : s);
    const timer = setInterval(recheck, 15_000);
    document.addEventListener("visibilitychange", recheck);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", recheck); };
  }, []);
  const [readFailed, setReadFailed] = useState(!initial);
  useEffect(() => startVisiblePoll(async (signal) => {
    try {
      const next = await pollHeadline(signal);
      if (signal.aborted) return;
      setResult(previous => reconcileHeadline(previous, next));
      setReadFailed(false);
    } catch {
      if (!signal.aborted) setReadFailed(true);
    }
  }, { ...browserPollEnvironment(), now: () => performance.now() }, 60_000, true), []);
  return (
    <section data-market-pulse-v1={initial ? encodeRibbon(initial) : undefined} aria-label="سنجه‌های اصلی بازار" dir="rtl" className="my-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {Object.entries(labels).map(([key, label]) => {
        const row = result?.metrics.find((item) => item.key === key);
        const value = row?.value;
        const sourceAt = row?.sourceAt;
        const present = typeof value === "number" && Number.isFinite(value);
        const status = !present ? (readFailed ? "خواندن داده بازار ناموفق بود" : "مقدار معتبر در منبع موجود نیست")
          : row?.marketClosed === true && row.unit === "index"
            ? (readFailed ? "بازار بسته · بازخوانی ناموفق" : "بازار بسته · آخرین شاخص")
            : readFailed ? "آخرین مقدار معتبر · بازخوانی ناموفق"
            : row?.state !== "ready" ? "آخرین مقدار معتبر" : "آخرین نرخ منبع";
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
