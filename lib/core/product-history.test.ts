import test from "node:test";
import assert from "node:assert/strict";
import {productHistory} from "./product-history";
import type {CodalN30Data,N30ProductRow} from "@/lib/fundamental/types";
const row:N30ProductRow={product_name:"محصول",market:"داخلی",market_basis:"section_header",qty_unit:"تن",production_qty:12,sales_qty:10,sales_amount:2,sales_rate:200000};
function report(end:string,products:N30ProductRow[]):CodalN30Data{
  return {symbol:"نمونه",report_kind:"ن-۳۰",period_end:end,fiscal_year:1405,unit:"میلیون ریال",period_total_amount:2,fy_cumulative_amount:7,products};
}
test("fixed 24 calendar months retain gaps, zero quantity and market / unit boundaries",()=>{
 const {periods,series}=productHistory([report("1405-08-30",[row,{...row,market:"صادراتی",qty_unit:"عدد"}]),report("1405-06-31",[{...row,sales_qty:0,sales_rate:null}]),report("1403-08-30",[row])],"1405-08");
 assert.equal(periods.length,24);assert.equal(periods.at(-1),"1403-09");assert.equal(series.size,2);
 const domestic=series.get(JSON.stringify(["محصول","داخلی","تن"]))!;
 assert.equal(domestic.months.has("1405-07"),false);
 assert.deepEqual(domestic.months.get("1405-06"),{production:12,sales:0,rate:null});
 assert.equal(domestic.months.has("1403-08"),false);
});
test("duplicates cannot supply a single product-month value",()=>{
 const {series}=productHistory([report("1405-08-30",[row,row])],"1405-08");
 assert.equal([...series.values()][0].months.get("1405-08"),null);
});
