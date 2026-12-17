import "server-only";
import { unstable_cache } from "next/cache";
import type { Reserve } from "./headline-reserve";

// Same callback/key across requests. A failure only reads a past entry.
// Always validate the retrieved timestamp, even if the cache treats it as fresh.
// Cache only the small public projection. Never serialize request credentials.
export const reserve: Reserve = (binding, snapshot) => unstable_cache(async () => {
  if (!snapshot) throw new Error("No replacement for public headline reserve");
  return snapshot;
}, ["public-headline-reserve-v1", binding], { revalidate: snapshot ? 30 : 7 * 86400 })();
