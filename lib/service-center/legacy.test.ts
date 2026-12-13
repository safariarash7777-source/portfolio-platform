import {test} from "node:test";
import assert from "node:assert/strict";
import {init,view} from "../../lab/pilot/commerce.mjs";
import {attachLegacy} from "./legacy";
import {content} from "./content";
const now=Date.now();
const row={id:"receipt",kind:"webinar",source:"document",user_id:"member",starts_at:new Date(now-1).toISOString(),expires_at:new Date(now+60000).toISOString(),revoked_at:null};
const proof={user:"member",kind:"course" as const,version:1,reference:"document",limit:0,used:0,followups:0,webinarIds:["lesson"],resources:[{title:"تمرین",url:"/handout",archive:false}]};
function setup(){
 const db={care:{cases:[]},legacyProofs:{receipt:structuredClone(proof)}};
 init(db,now);
 return db;
}
test("owner, evidence and kind are required, manual standing grants nothing",()=>{
 for(const bad of [{user_id:"other"},{source:"wrong"},{kind:"manual"},{kind:"consulting"},{revoked_at:row.starts_at}]){
  const db=setup();
  attachLegacy(db,[{...row,...bad}],now);
  const own=view(db,bad.user_id??"member",now);
  assert(!own.rights.course&&!own.rights.review);
  if(bad.source||bad.user_id||bad.kind==="consulting")assert.equal(own.prior.length,1);
 }
});
test("protected content refuses another owner, expired access and unavailable webinar",()=>{
 const db=setup(),detach=attachLegacy(db,[row],now);
 for(const kind of ["resource","webinar"]){
  const url=new URL("https://example.invalid/?grant=legacy-receipt&index=0&kind="+kind);
  const sessions=[{id:"lesson",status:"published",title:"جلسه",description:null}];
  const check=(id:string,at:number)=>content(url,view(db,id,at),sessions).status;
  assert.equal(check("member",now),200);
  assert.equal(check("other",now),403);
  assert.equal(check("member",now+60000),403);
  if(kind==="webinar"){sessions[0].status="cancelled";assert.equal(check("member",now),403)}
 }
 detach();
 assert.equal(view(db,"member",now).grants.length,0);
});
