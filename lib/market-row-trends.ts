import type { TrendPoint } from "./core/trend";

export const MAX_ROW_SYMBOLS = 8;
export const MAX_ROW_HISTORY = 420;
const normalizedSymbol = /^[\p{L}\p{N} ._\-\u200c]+$/u;
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
export function parseRowSymbols(input: string[]) {
  if(!input.length||input.length>MAX_ROW_SYMBOLS||input.some(x=>x.length>48||!normalizedSymbol.test(x)))return null;
  return [...new Set(input)].sort();
}
export function rowTrendPoints(rows: unknown, symbols: readonly string[], since: string, today: string) {
  if(!Array.isArray(rows)||rows.length>=MAX_ROW_HISTORY)return null;
  const allowed=new Set(symbols);
  const bySymbol=new Map<string,Map<string,{id:number;close:unknown}>>();
  for(const item of rows){
    if(!item || typeof item!=="object") return null;
    const {id,symbol,trade_date,close}=item;
    if(!allowed.has(symbol)||!Number.isSafeInteger(id)||id<1||typeof trade_date!=="string"||!isoDay.test(trade_date)||trade_date<since||trade_date>today)return null;
    const ts=Date.parse(trade_date);
    if(!Number.isFinite(ts)||new Date(ts).toISOString().slice(0,10)!==trade_date)return null;
    const series=bySymbol.get(symbol)??new Map<string,{id:number;close:unknown}>();
    if(!series.has(trade_date)||series.get(trade_date)!.id<id)series.set(trade_date,{id,close});
    bySymbol.set(symbol,series);
  }
  return symbols.flatMap(id=>{
    const dates=bySymbol.get(id);
    if(!dates)return [];
    const points:TrendPoint[]=[...dates].flatMap(([date,v])=>typeof v.close==="number"&&Number.isFinite(v.close)&&v.close>0?[{date,price:v.close}]:[]).sort((a,b)=>a.date.localeCompare(b.date)).slice(-12);
    return points.length>1?[{id,points}]:[];
  });
}
