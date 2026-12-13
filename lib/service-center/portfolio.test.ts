import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import Module, { createRequire } from "node:module";

// Use the same isolated Next server alias as portfolio/service-read.test.ts.
const require = createRequire(import.meta.url);
const resolver = Module as unknown as { _resolveFilename: (specifier: string, ...args: unknown[]) => string };
const original = resolver._resolveFilename;
resolver._resolveFilename = function (specifier, ...args) {
  return specifier === "server-only" ? require.resolve("next/dist/compiled/server-only/empty.js") : original.call(this, specifier, ...args);
};

test("owner-filtered ledger shows only preview fields; stale, empty and failed reads cannot share data", async () => {
  const {syncPortfolio} = await import("./portfolio");
  const care: typeof import("../../lab/pilot/care.mjs") = await import("../../lab/pilot/care.mjs");
  const db = {shop:{grants:[]}};
  const id=randomUUID(),version=randomUUID(),now=Date.now();
  care.init(db,now);
  let actor=id, empty=false, broken=false;
  const filters:unknown[]=[];
  const client={
    auth:{getUser:async()=>({data:{user:{id:actor}},error:null})},
    from(table:string) {
      const q={
        select:()=>q,order:()=>q,limit:()=>q,maybeSingle:()=>q,abortSignal:()=>q,
        eq(key:string,value:string){filters.push([table,key,value]);return q},
        then(resolve:(value:unknown)=>void) {
          if(table==="member_holding_versions") return resolve({data:empty?[]:[{id:version,version:3,note:"NOT_SHARED",created_at:new Date(now).toISOString()}],error:null});
          if(table==="member_holding_positions") return resolve({data:[{position_key:"cash",unit:"عدد",manual_label:"نمونه",qty:null,as_of:"2026-12-01",cost_basis:2000}],error:broken?{}:null});
          return resolve({data:null,error:null});
        }
      };
      return q;
    }
  } as unknown as SupabaseClient;
  const read=async()=>{
    await syncPortfolio(client,db,id,now);
    return care.view(db,id,now);
  };
  assert.deepEqual((await read()).file,{holdingsVersionId:version,version:3,asOf:now,positions:[{title:"نمونه",quantity:null,unit:"عدد",asOf:"2026-12-01"}]});
  assert.deepEqual(filters.slice(0,2),[["member_holding_versions","user_id",id],["member_holding_positions","version_id",version]]);
  assert.ok(!JSON.stringify(db).includes(version));
  broken=true;
  assert.equal((await read()).fileState,"error");
  empty=true;
  assert.equal((await read()).fileState,"empty");
  actor=randomUUID();
  assert.equal((await read()).fileState,"error");
});

test("cashflow preview only shares versioned period totals, preserving null and isolating owner", async()=>{
  const { syncPortfolio }=await import("./portfolio");
  const care:typeof import("../../lab/pilot/care.mjs")=await import("../../lab/pilot/care.mjs");
  const id=randomUUID(), version=randomUUID(), db={shop:{grants:[]}}, now=Date.now();
  care.init(db,now);
  const header={id:version,user_id:id,period_start:"2026-10-01",period_end:"2026-10-31",version:2,
    created_at:new Date(now).toISOString(),entry_count:1,
    account_definitions:[{accountKey:"bank",label:"PRIVATE_BANK"}],scope_account_keys:["bank"],
    opening:{amountToman:-100,atStartOn:"2026-10-01",source:{label:"اعلام عضو",observedOn:"2026-10-01"}},
    coverage:{planned:{status:"unknown",memberAffirmed:false,source:null},actual:{status:"partial",memberAffirmed:false,source:null}}};
  const item={version_id:version,entry_key:"income",basis:"actual",kind:"income",amount_toman:1000,
    occurred_on:"2026-10-02",source:null,category:null,note:"NOT_SHARED",account_key:"bank",
    from_account_key:null,to_account_key:null};
  let actor=id, empty=false;
  const client={
    auth:{getUser:async()=>({data:{user:{id:actor}},error:null})},
    from(table:string) {
      const filters:Record<string,string>={};
      let single=false;
      const q={
        select:()=>q,order:()=>q,limit:()=>q,maybeSingle:()=>{single=true;return q},abortSignal:()=>q,
        eq(key:string,value:string){filters[key]=value;return q},
        then(resolve:(value:unknown)=>void) {
          if(table==="member_cash_flow_versions" && filters.user_id===id){
            return resolve({data:empty ? null : single ? header : [],error:null});
          }
          if(table==="member_cash_flow_entries" && filters.version_id===version)return resolve({data:[item],error:null});
          return resolve({data:null,error:{code:"NO_HOLDINGS"}});
        }
      };
      return q;
    }
  } as unknown as SupabaseClient;
  const read=async()=>{await syncPortfolio(client,db,id,now);return care.view(db,id,now)};
  const result=await read();
  assert.equal(result.fileState,"error");
  assert.deepEqual(result.budget,{cashFlowVersionId:version,version:2,asOf:now,startOn:"2026-10-01",endOn:"2026-10-31",
    actual:{income:1000,expense:null,complete:false},planned:{income:null,expense:null,complete:false}});
  assert.equal(JSON.stringify(db).includes(version),false);
  item.version_id=randomUUID();
  assert.equal((await read()).budgetState,"error");
  empty=true;
  assert.equal((await read()).budgetState,"empty");
  actor=randomUUID();
  assert.equal((await read()).budgetState,"error");
});
