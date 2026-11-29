import {test} from "node:test";
import assert from "node:assert/strict";
import {MAX_ROW_HISTORY,parseRowSymbols,rowTrendPoints} from "./market-row-trends";
import {extractDailySeries} from "./core/trend";
test("bounds request count and rejects reserved PostgREST syntax",()=>{
 assert.deepEqual(parseRowSymbols(["عیار","فولاد","عیار"]),["عیار","فولاد"]);
 assert.equal(parseRowSymbols(["hello,world"]),null);
 assert.equal(parseRowSymbols(Array.from({length:9},(_,i)=>String(i))),null);
});
test("daily closes deduped by last id, not an invented trend from a single point",()=>{
 const row=(id:number,symbol:string,trade_date:string,close:number|null)=>({id,symbol,trade_date,close});
 const rows=[row(5,"فولاد","2026-11-27",120),row(3,"فولاد","2026-11-27",110),row(1,"فولاد","2026-11-26",100),row(2,"عیار","2026-11-26",90)];
 assert.deepEqual(rowTrendPoints(rows,["فولاد","عیار"],"2026-11-25","2026-11-28"),[{id:"فولاد",points:[{date:"2026-11-26",price:100},{date:"2026-11-27",price:120}]}]);
 assert.equal(rowTrendPoints(rows,["عیار"],"2026-11-25","2026-11-28"),null);
 assert.equal(rowTrendPoints(Array(MAX_ROW_HISTORY).fill(rows[0]),["فولاد"],"2026-11-25","2026-11-28"),null);
 assert.equal(rowTrendPoints([row(1,"فولاد","2026-11-31",100)],["فولاد"],"2026-11-25","2026-12-02"),null);
});
test("broad board only adds actual assets and refuses a mixed unit",()=>{
 const rows=[
  {captured_at:"2026-11-25T12:00:00Z",section:"gold",payload:[{id:"XAUUSD",unit:"usd",price:3500},{id:"IR_COIN_EMAMI",unit:"toman",price:120}]},
  {captured_at:"2026-11-26T12:00:00Z",section:"gold",payload:[{id:"XAUUSD",unit:"usd",price:3510},{id:"IR_COIN_EMAMI",unit:"usd",price:130}]},
 ];
 assert.deepEqual(extractDailySeries(rows).map(x=>x.id),[]);
 assert.deepEqual(extractDailySeries(rows,true).map(x=>[x.id,x.points.length]),[["XAUUSD",2]]);
});
