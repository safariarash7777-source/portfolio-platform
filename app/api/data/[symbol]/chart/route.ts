import { readSymbolHistory } from "@/lib/core/history";
import { netIndividualFlow } from "@/lib/core/engine";

export async function GET(_request: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const result = await readSymbolHistory(decodeURIComponent(symbol), 400);
  if (result.state === "error") {
    return Response.json({ error: "history_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const points = result.data.map(day => ({
    time: Date.parse(day.trade_date + "T00:00:00Z") / 1000,
    close: day.close,
    netFlow: netIndividualFlow(day),
  }));
  return Response.json(points, { headers: { "Cache-Control": "public, s-maxage=60" } });
}
