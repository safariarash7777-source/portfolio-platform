import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as crypto from "node:crypto";
import ts from "typescript";
import * as cache from "../../../../lib/fundamental/monthly-sales-cache";

const route = ts.transpileModule(readFileSync(new URL("./route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const original = "2026-10-01T10:00:00.000Z";
const failure = (code:string) => Object.assign(new Error("offline"), {code});

async function fixture() {
  let now = Date.parse(original), calls = 0;
  let transport: () => Promise<Response> = async () => Response.json([{checkedAt:original}]);
  const deps:Record<string, unknown> = {
    "node:crypto": crypto, "next/server": { NextResponse: Response },
    "@/lib/stored-read-diagnostics": {logStoredReadFailure: () => {}},
    "@/lib/fundamental/monthly-sales-cache": {...cache, createMonthlyCache:()=>cache.createMonthlyCache(()=>now)},
    "@/lib/fundamental/monthly-stored-history": {
      readSymbolHistory:async (_period:string, _symbol:string, read:(table:string, params:URLSearchParams)=>Promise<unknown[]>)=>
        (await read("codal_reports",new URLSearchParams()))[0],
    },
  };
  const exports = {} as {GET:(req:Request)=>Promise<Response>};
  runInNewContext(route, {
    exports, require:(name:string)=>deps[name], Error, AggregateError, URL, AbortController, AbortSignal,
    process:{env:{NEXT_PUBLIC_SUPABASE_URL:"https://offline.invalid",NEXT_PUBLIC_SUPABASE_ANON_KEY:"fixture"}},
    fetch:()=>{calls++;return transport();},
  });
  const get=()=>exports.GET(new Request("https://offline.invalid/?period=1405-06&symbol=test"));
  assert.equal((await (await get()).json()).readState,"fresh");
  now+=65000;
  return async (next:typeof transport) => {
    transport=next;
    calls=0;
    const response=await get();
    return {calls,status:response.status,body:await response.json()};
  };
}

for(const code of ["ENETUNREACH","EHOSTUNREACH","ECONNREFUSED"]) {
  test("disconnected request retains original timestamp after one retry: "+code,async()=>{
    const read=await fixture();
    const result=await read(async()=>{throw new TypeError("fetch failed",{cause:failure(code)});});
    assert.equal(result.calls,2);
    assert.equal(result.status,200);
    assert.deepEqual(result.body,{checkedAt:original,readState:"retained"});
  });
}
test("direct socket error and aggregate network failure can recover on second attempt",async()=>{
  for(const error of [failure("ECONNREFUSED"),new TypeError("fetch failed",{cause:{code:"EHOSTUNREACH"}}),new TypeError("fetch failed",{
    cause:new AggregateError([failure("ENETUNREACH"),failure("EHOSTUNREACH")])})]){
    const read=await fixture();
    let first=true;
    const result=await read(async()=>{
      if(first){first=false;throw error;}
      return Response.json([{checkedAt:new Date(Date.parse(original)+65000).toISOString()}]);
    });
    assert.equal(result.calls,2);
    assert.equal(result.body.readState,"fresh");
  }
});
test("TLS, mixed failures, denial and malformed bodies cannot retain an earlier result",async()=>{
  for(const bad of [
    async()=>{throw new TypeError("failed",{cause:failure("CERT_HAS_EXPIRED")});},
    async()=>{throw new TypeError("failed",{cause:new AggregateError([failure("ENETUNREACH"),failure("CERT_HAS_EXPIRED")])});},
    async()=>new Response(null,{status:403}),
    async()=>new Response("{"),
    async()=>Object.assign(Response.json([]),{json:async()=>{throw failure("ENETUNREACH");}}),
  ]){
    const read=await fixture();
    const result=await read(bad);
    assert.equal(result.calls,1);
    assert.equal(result.status,503);
    assert.equal(result.body.checkedAt,undefined);
    assert.equal((await read(async()=>{throw failure("ECONNREFUSED");})).status,503);
  }
});
