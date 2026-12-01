import "server-only";
import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { readStoredHeadlines } from "./stored-headlines";

/** Share only a completed public snapshot. The upstream deadline remains in the reader.
 * Recalculate freshness on every response, including during failed revalidation. */
export async function readPublicHeadlines() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon || process.env.VERCEL !== "1") return readStoredHeadlines();
  const binding = createHash("sha256").update(JSON.stringify([url, anon])).digest("hex");
  const load = () => readStoredHeadlines({ environment: { url, anon } });
  const result = await unstable_cache(load, ["public-market-headlines-v1", binding], { revalidate: 30 })();
  const now = Date.now();
  const retained = now - result.readAt > 90_000;
  return {
    ...result,
    readAt: now,
    metrics: result.metrics.map(row => {
      if (row.state !== "ready") return row;
      const oldest = Math.min(row.sourceAt ?? 0, row.receivedAt ?? 0);
      return retained || now - oldest >= 1_800_000 ? { ...row, state: "stale" as const } : row;
    }),
  };
}
