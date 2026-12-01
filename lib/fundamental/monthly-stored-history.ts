import { jalaliYmdToGregorian } from "../core/jalali";
import { monthOffset, salesHistory, type SalesFiling, type SalesNotice } from "./monthly-sales-screen";

export type MonthlyTableRead = <T>(table:string, filters:URLSearchParams) => Promise<T[]>;

export const monthlyFilingProjection = [
  "id,symbol,title,source_url,captured_at,storedPeriod:period_end",
  "reportPeriod:data->>period_end,reportSymbol:data->>symbol,amount:data->period_total_amount",
  "unit:data->>unit,measure:data->>monthly_measure,months:raw->>period_months,parser:raw->>parser_version",
  "publicationDate:raw->>date_publish,publicationTime:raw->>time_publish",
].join(",");
// Capture the upper ID once. New inserts belong to the next refresh. Never
// treat the API's per-request row cap or a failed continuation as end-of-data.
export async function monthlyPages<T extends {id:number}>(read:MonthlyTableRead,table:string,filters:URLSearchParams,maxRows=30000):Promise<T[]> {
  const head = new URLSearchParams(filters);
  head.set("select","id"); head.set("order","id.desc"); head.set("limit","1");
  const [last] = await read<{id:number}>(table,head);
  if (!last) return [];
  const max = last.id;
  if (!Number.isSafeInteger(max) || max < 1) throw new Error("Invalid boundary");
  filters.set("order","id.asc"); filters.set("limit","800"); filters.append("id","lte."+max);
  const all:T[] = [];
  let cursor = 0;
  while (cursor < max) {
    const query = new URLSearchParams(filters);
    query.append("id","gt."+cursor);
    const batch = await read<T>(table,query);
    if (!batch.length) throw new Error("Incomplete ordered read");
    for (const row of batch) {
      if (!Number.isSafeInteger(row.id) || row.id <= cursor || row.id > max) throw new Error("Invalid order");
      cursor=row.id;
      all.push(row);
    }
    if (all.length > maxRows) throw new Error("Read too large");
  }
  return all;
}
export function monthlyInterval(first:string,last:string) {
  const a = jalaliYmdToGregorian(first+"-01"), b = jalaliYmdToGregorian(monthOffset(last,1)+"-01");
  return "and(period_end.gte."+a+",period_end.lt."+b+")";
}
export async function readSymbolHistory(period:string, symbol:string, read:MonthlyTableRead, maxRows?:number) {
  const reports = new URLSearchParams({select:monthlyFilingProjection, symbol:"eq."+symbol, report_kind:"eq.ن-۳۰", data:"not.is.null",
    or:"("+monthlyInterval(monthOffset(period,-11),period)+")"});
  const feed = new URLSearchParams({select:"id,symbol,title,link", symbol:"eq."+symbol, category:"eq.ماهانه"});
  const [filings, notices] = await Promise.all([
    monthlyPages<SalesFiling>(read,"codal_reports",reports,maxRows),
    monthlyPages<SalesNotice & {id:number}>(read,"codal_feed",feed,maxRows),
  ]);
  return {...salesHistory(period,symbol,filings,notices), checkedAt:new Date().toISOString()};
}
