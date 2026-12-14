import "server-only";
import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { createHeadlineReader, HEADLINE_TTL_SECONDS } from "./headline-cache";
import { readStoredHeadlines } from "./stored-headlines";

const read = createHeadlineReader();

export async function readPublicHeadlines() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon || process.env.VERCEL !== "1") return readStoredHeadlines();
  const binding = createHash("sha256").update(JSON.stringify([
    process.env.VERCEL_PROJECT_ID, process.env.VERCEL_ENV, process.env.VERCEL_DEPLOYMENT_ID, url, anon,
  ])).digest("hex");
  // Only the four public rows are shared. A failed origin read throws, so
  // the platform never stores the route's 503 placeholder as a success.
  const projected = unstable_cache(
    () => readStoredHeadlines({ environment: { url, anon } }),
    ["market-public-headline-v1", binding],
    { revalidate: HEADLINE_TTL_SECONDS },
  );
  return read(binding, projected);
}
