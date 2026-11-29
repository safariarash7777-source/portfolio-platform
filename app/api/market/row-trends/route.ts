import { NextResponse } from "next/server";
import { MAX_ROW_HISTORY, parseRowSymbols, rowTrendPoints } from "@/lib/market-row-trends";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const unavailable=()=>NextResponse.json({series:[],state:"unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
export async function GET(req:Request){
  const symbols=parseRowSymbols(new URL(req.url).searchParams.getAll("symbol"));
  if(!symbols)return NextResponse.json({series:[],state:"invalid"},{status:400,headers:{"Cache-Control":"no-store"}});
  const base=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!base||!anon)return unavailable();
  const now=Date.now(), day=86_400_000;
  const since=new Date(now-30*day).toISOString().slice(0,10), today=new Date(now).toISOString().slice(0,10);
  const qs=new URLSearchParams({
    select:"id,symbol,trade_date,close",symbol:`in.(${symbols.map(s=>JSON.stringify(s)).join(",")})`,
    trade_date:`gte.${since}`,and:`(trade_date.lte.${today})`,order:"trade_date.desc,id.desc",limit:String(MAX_ROW_HISTORY),
  });
  try{
    const res=await fetch(`${base.replace(/\/+$/,"")}/rest/v1/symbol_history?${qs}`,{
      headers:{apikey:anon,Authorization:`Bearer ${anon}`},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(3500),
    });
    if(!res.ok)return unavailable();
    // A reduced PostgREST limit is still usable for the returned daily points only.
    const series=rowTrendPoints(await res.json(),symbols,since,today);
    if(!series)return unavailable();
    return NextResponse.json({series,state:"ready"},{headers:{"Cache-Control":"public, max-age=60, s-maxage=120"}});
  }catch{return unavailable();}
}
