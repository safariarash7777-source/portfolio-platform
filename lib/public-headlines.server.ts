import "server-only";
import { createHash } from "node:crypto";
import { createHeadlineReader } from "./headline-cache";
import { readStoredHeadlines } from "./stored-headlines";
import { reserve } from "./headline-reserve.server";

const read = createHeadlineReader(Date.now, reserve);

export async function readPublicHeadlines() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon || process.env.VERCEL !== "1") return readStoredHeadlines();
  const binding = createHash("sha256").update(JSON.stringify([process.env.VERCEL_ENV, url, anon])).digest("hex");
  return read(binding, () => readStoredHeadlines({
    environment: { url, anon },
    onFailure: info => console.warn("market.headline.read_failed", info),
  }));
}
