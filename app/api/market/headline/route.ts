import { NextResponse } from "next/server";
import { buildStoredMarketHeadline, readStoredHeadlines } from "@/lib/stored-headlines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const stored = await readStoredHeadlines({ signal: request.signal }).catch(() => null);
  return NextResponse.json(stored ?? buildStoredMarketHeadline({}, Date.now()), {
    status: stored ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
