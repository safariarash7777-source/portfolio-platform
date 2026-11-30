import type {CodalN30Data} from "@/lib/fundamental/types";
import {monthlyMarket,withKnownMonthlyQuantities} from "./monthly-quantity";
import {comparableMonthlyReports,dedupeByMonth,meaningfulRate} from "./monthlyReport";

export function productHistory(reports: CodalN30Data[], end: string) {
  const months = dedupeByMonth(comparableMonthlyReports(reports));
  const last = Number(end.slice(0,4))*12 + Number(end.slice(5,7))-1;
  const periods = Array.from({length:24},(_,i)=>{
    const index=last-i;
    return Math.floor(index/12)+"-"+String(index%12+1).padStart(2,"0");
  });
  type Values = {production:number|null; sales:number|null; rate:number|null};
  const series = new Map<string,{name:string;market:string;unit:string;months:Map<string,Values|null>}>();
  for(const period of periods){
    const report=months.get(period);
    if(!report) continue;
    for(const row of report.products){
      const market=monthlyMarket(row);
      if(market!=="داخلی" && market!=="صادراتی") continue;
      const checked=withKnownMonthlyQuantities({...report,products:[row]});
      const unit=checked.qty_unit;
      if(!unit || !row.product_name) continue;
      const key=JSON.stringify([row.product_name,market,unit]);
      const entry=series.get(key) ?? {name:row.product_name,market,unit,months:new Map<string,Values|null>()};
      const p=checked.products[0];
      entry.months.set(period,entry.months.has(period)?null:{production:p.production_qty,sales:p.sales_qty,rate:meaningfulRate(p)});
      series.set(key,entry);
    }
  }
  return {periods,series};
}
