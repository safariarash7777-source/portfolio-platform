import { NextResponse } from "next/server";
import { buildStoredMarketHeadline } from "@/lib/stored-headlines";

import { readPublicHeadlines } from "@/lib/public-headlines.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const stored = await readPublicHeadlines().catch(() => null);
  return NextResponse.json(stored ?? buildStoredMarketHeadline({}, Date.now()), {
    status: stored ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
