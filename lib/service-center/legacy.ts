import type {CommerceDB, Grant, Resource} from "@/lab/pilot/commerce.mjs";

type Standing = {id:string;user_id:string;kind:string;source:string|null;starts_at:string;expires_at:string;revoked_at:string|null};
type Proof = {
  user:string; reference:string; version:number; kind:"course"|"review";
  limit:number;used:number;followups:number;webinarIds:string[];resources:Resource[];
};
type RecordDB=CommerceDB & {legacyProofs?:Record<string,Proof>;care:{cases:unknown[]}};
const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;

// Only a reviewed receipt bound to this owner and exact entitlement may create
// a benefit. The server-side test manifest is never supplied by a browser.
export function attachLegacy(db:RecordDB,rows:Standing[],now:number){
 const grants=db.shop.grants, prior=db.shop.prior;
 db.shop.grants=[...grants];
 db.shop.prior=[...prior];
 for(const row of rows){
  const starts=Date.parse(row.starts_at),expires=Date.parse(row.expires_at);
  if(row.revoked_at||!(starts<=now&&now<expires)||row.kind==="manual")continue;
  const proof=db.legacyProofs?.[row.id];
  const id="legacy-"+row.id;
  const course=row.kind==="webinar";
  if(!proof||proof.user!==row.user_id||!proof.reference||proof.reference!==row.source||
   !count(proof.version)||proof.version<1||
   !(course?proof.kind==="course"&&Array.isArray(proof.webinarIds)&&proof.webinarIds.length>0&&Array.isArray(proof.resources):
    row.kind==="consulting"&&proof.kind==="review"&&count(proof.limit)&&proof.limit>0&&count(proof.used)&&proof.used<=proof.limit&&count(proof.followups))){
   db.shop.prior.push({id,user:row.user_id,note:"تعهد خرید قبلی نیاز به بررسی دستی دارد. کد پیگیری "+row.id.slice(0,8)});
   continue;
  }
  const consumed=db.care.cases.filter(c=>(c as {reviewId:string}).reviewId===id).length;
  const grant:Grant={id,user:row.user_id,prior:true,kind:proof.kind,starts,expires,source:"رسید پیشین "+proof.reference,
   product:course?"group":"solo",version:proof.version,level:course?"group":"none",
   service:course?"none":"portfolio",limit:course?0:proof.limit,used:course?0:proof.used+consumed,
   followups:course?0:proof.followups,resources:course?proof.resources:[],webinarIds:course?proof.webinarIds:[]};
  db.shop.grants.push(grant);
 }
 // Discard only the ephemeral projection before persistence. Retain new purchases.
 return ()=>{
  db.shop.grants=db.shop.grants.filter(g=>!g.id.startsWith("legacy-"));
  db.shop.prior=prior;
 };
}
