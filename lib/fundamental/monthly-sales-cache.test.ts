import test from "node:test";
import assert from "node:assert/strict";
import { createMonthlyCache, applySalesThreshold, MonthlySourceFailure } from "./monthly-sales-cache";
import { MONTHLY_SCREEN_FRESH_MS, MONTHLY_SCREEN_RETAIN_MS } from "./monthly-sales-clocks";
import type { MonthlySalesScreen, ScreenRow } from "./monthly-sales-screen";

test("only complete successful values survive a transient refresh, retaining the original clock and binding",async()=>{
  let now=10000, calls=0;
  const value={checkedAt:new Date(now).toISOString(),rows:[1]};
  const read=createMonthlyCache<typeof value>(()=>now);
  const first=()=>{calls++;return Promise.resolve(value);};
  await Promise.all([read("binding-a/month",first),read("binding-a/month",first)]);
  assert.equal(calls,1);
  now+=MONTHLY_SCREEN_FRESH_MS+1;
  const fail=async()=>{throw new MonthlySourceFailure(true);};
  const old=await read("binding-a/month",fail);
  assert.equal(old.readState,"retained");assert.equal(old.snapshot.checkedAt,value.checkedAt);
  await assert.rejects(read("binding-b/month",fail));
  now+=MONTHLY_SCREEN_RETAIN_MS;
  await assert.rejects(read("binding-a/month",fail));
});
test("authorization or malformed-source failure cannot populate first-read cache or reuse previous response",async()=>{
  let now=500;const read=createMonthlyCache(()=>now);
  const fail=async()=>{throw new MonthlySourceFailure(false);};
  await assert.rejects(read("a",fail));
  assert.equal((await read("a",async()=>({checkedAt:new Date(now).toISOString()}))).readState,"fresh");
  now+=MONTHLY_SCREEN_FRESH_MS+1;
  await assert.rejects(read("a",fail));
  await assert.rejects(read("a",async()=>{throw new MonthlySourceFailure(true);}));
});
test("changing the threshold reprojects outcomes consistently without modifying the cached screen or clock",()=>{
  const rows=[50,20,null].map((growth,i)=>({symbol:String(i),eligible:true,industry:null,reason:null,current:null,previous:null,growth,passed:growth===null?null:true} satisfies ScreenRow));
  const base:MonthlySalesScreen={period:"1405-07",previousPeriod:"1404-07",checkedAt:"old",minGrowth:0,rows,coverage:{universe:3,eligible:3,calculable:2,passed:2,excluded:{},universeSource:"",rosterUpdatedAt:null}};
  const projected=applySalesThreshold(base,50);
  assert.deepEqual(projected.rows.map(r=>r.passed),[true,false,null]);
  assert.equal(projected.coverage.passed,1);assert.equal(projected.checkedAt,"old");assert.equal(base.coverage.passed,2);
  assert.equal(base.rows[1].passed,true);
});

test("an expired hosted snapshot triggers one shared direct reread, without renewing the old clock",async()=>{
  const now = Date.UTC(2026,10,21,7);
  const read = createMonthlyCache(() => now);
  const yesterday = {checkedAt:new Date(now - MONTHLY_SCREEN_RETAIN_MS - 1).toISOString()};
  const today = {checkedAt:new Date(now).toISOString()};
  let reloads = 0;
  const reload = async () => {reloads++; return today;};
  const requests = await Promise.all([1,2].map(() => read("same",async()=>yesterday,reload)));
  assert.equal(reloads,1);
  for (const result of requests) assert.deepEqual(result,{snapshot:today,readState:"fresh"});
  await assert.rejects(read("failed",async()=>yesterday,async()=>{throw new MonthlySourceFailure(true);}));
  await assert.rejects(read("still-old",async()=>yesterday,async()=>yesterday));
});

test("the first hosted read waits for a shared refresh, even after two hours idle",async()=>{
  const {oncePerRead}=await import("./monthly-sales-cache");
  const now=Date.now(), fresh={checkedAt:new Date(now).toISOString(),count:298};
  const stale={checkedAt:new Date(now-7200000).toISOString(),count:236};
  const read=createMonthlyCache<typeof fresh>(()=>now);
  let calls=0;
  const refresh=oncePerRead(async()=>{calls++;return fresh;});
  const hosted=async()=>{void refresh();return stale;};
  for (const result of await Promise.all(Array.from({length:10},()=>read("board",hosted,refresh)))) {
    assert.deepEqual(result,{snapshot:fresh,readState:"fresh"});
  }
  assert.equal(calls,1);
});
test("transient failure retains only the newest complete snapshot with its original time",async()=>{
  let now=Date.now();
  const read=createMonthlyCache(()=>now);
  const old={checkedAt:new Date(now).toISOString()};
  await read("a",async()=>old);
  now+=7200000;
  const newer={checkedAt:new Date(now-90000).toISOString()};
  const offline=async()=>{throw new MonthlySourceFailure(true);};
  assert.deepEqual(await read("a",async()=>newer,offline),{snapshot:newer,readState:"retained"});
  assert.deepEqual(await read("a",async()=>old,offline),{snapshot:newer,readState:"retained"});
  assert.deepEqual(await read("cold",async()=>newer,offline),{snapshot:newer,readState:"retained"});
  await assert.rejects(read("cold",async()=>newer,async()=>{throw new MonthlySourceFailure(false);}));
  await assert.rejects(read("cold",offline));
  await assert.rejects(read("bad",async()=>({checkedAt:"wrong"}),offline));
});

test("cold retained read survives a second outage and throttling respects the retry clock per key",async()=>{
  let now=Date.now(),calls=0;
  const read=createMonthlyCache(()=>now);
  const old={checkedAt:new Date(now-7200000).toISOString()};
  const limit=async()=>{calls++;throw new MonthlySourceFailure(true,90000);};
  assert.equal((await read("x",async()=>old,limit)).snapshot,old);
  now+=89999;
  assert.equal((await read("x",limit)).snapshot,old);
  assert.equal(calls,1);
  await assert.rejects(read("y",limit));
  now+=1;
  assert.equal((await read("x",limit)).snapshot,old);
  assert.equal(calls,3);
  now+=MONTHLY_SCREEN_RETAIN_MS;
  await assert.rejects(read("x",limit));
});
test("retry delay accepts HTTP dates and seconds and uses a bounded default for unknowns",async()=>{
  const {retryDelay}=await import("./monthly-sales-cache");
  assert.equal(retryDelay("120"),120000);
  assert.equal(retryDelay(new Date(30000).toUTCString(),1000),29000);
  assert.equal(retryDelay(null),60000);
});
