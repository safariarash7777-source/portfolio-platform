import { NextResponse } from "next/server";
import { buildStoredMarketHeadline } from "@/lib/stored-headlines";

import { readPublicHeadlines } from "@/lib/public-headlines.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request?: Request) {
  const stored = await readPublicHeadlines().catch(() => null);
  const probe = request?.headers.get("x-market-check");
  const headers = new Headers({ "Cache-Control": "private, no-store, max-age=0" });
  if (probe && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(probe)) {
    headers.set("X-Market-Check", probe);
    headers.set("X-Market-Now", String(Date.now()));
  }
  return NextResponse.json(stored ?? buildStoredMarketHeadline({}, Date.now()), {
    status: stored ? 200 : 503,
    headers,
  });
}
