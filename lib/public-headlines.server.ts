import "server-only";
import { createHash } from "node:crypto";
import { createHeadlineReader } from "./headline-cache";
import { readStoredHeadlines } from "./stored-headlines";

const read = createHeadlineReader();

export async function readPublicHeadlines() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon || process.env.VERCEL !== "1") return readStoredHeadlines();
  const binding = createHash("sha256").update(JSON.stringify([url, anon])).digest("hex");
  return read(binding, () => readStoredHeadlines({ environment: { url, anon } }));
}
