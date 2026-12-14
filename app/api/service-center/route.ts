import { createClient as isolatedClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { servicesEnabled } from "@/lib/service-center/enabled";
import { syncPortfolio } from "@/lib/service-center/portfolio";
import {attachLegacy} from "@/lib/service-center/legacy";
import {content} from "@/lib/service-center/content";
import * as commerce from "@/lab/pilot/commerce.mjs";
import * as care from "@/lab/pilot/care.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const json = (body:unknown,status=200) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const fail = (status:number,error="دریافت خدمات ممکن نشد. دوباره تلاش کنید.")=>json({error},status);

async function handle(request:Request) {
 if(!servicesEnabled() || request.headers.get("host")!==new URL(process.env.NEXT_PUBLIC_APP_URL!).host)return fail(404,"این محیط فعال نیست.");
 const writing=request.method==="POST";
 let body: Record<string,unknown>={};
 if(writing){
  const origin=process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
  if(request.headers.get("origin")!==origin||request.headers.get("content-type")?.split(";")[0]!=="application/json")return fail(403);
  const raw=await request.text();
  if(raw.length>64000)return fail(413);
  try{body=JSON.parse(raw)}catch{return fail(400)}
  if(typeof body?.action!=="string")return fail(400);
 }
 const client=await createClient();
 const {data:{user},error}=await client.auth.getUser();
 if(error||!user)return fail(401,"دوباره وارد شوید.");
 const profile=await client.from("profiles").select("role,full_name").eq("id",user.id).single();
 if(profile.error||!profile.data)return fail(403,"نقش حساب قابل تأیید نیست.");
 const admin=profile.data.role==="admin";
 const id=admin?"admin":user.id;
 const [sessions,registrations,prior]=await Promise.all([
  client.from("webinars").select("id,title,starts_at,status,description").order("starts_at"),
  client.from("webinar_registrations").select("webinar_id").eq("user_id",user.id).in("payment_status",["free","paid"]),
  client.from("entitlements").select("id,user_id,source,kind,starts_at,expires_at,revoked_at")
 ]);
 if(sessions.error||registrations.error||prior.error)return fail(503);
 const enrolled=new Set(registrations.data.map(r=>r.webinar_id));
 // Only the test aggregate uses a server credential. All identity, holdings and
 // entitlement queries above and below use the original session under RLS.
 const cloud=process.env.VERCEL_ENV==="preview";
 const store=cloud? client.from("service_center_preview"):isolatedClient(process.env.SERVICE_CENTER_TEST_URL!,process.env.SERVICE_CENTER_TEST_KEY!,{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 }).from("service_center_preview");
 for(let attempt=0;attempt<5;attempt++){
  const read=store.select("revision,payload").eq("singleton",true).single();
  if(cloud)read.setHeader("x-pilot-key",process.env.SERVICE_CENTER_TEST_KEY!);
  const result=await read;
  if(result.error||!result.data)return fail(503);
  const {revision,payload}=result.data;
  const db:object=payload;
  const now=Date.now();
  const fresh=!Object.hasOwn(db,"shop");
  commerce.init(db,now);
  care.init(db,now);
  if(fresh){
   // The independent lab personas never enter a signed-in member's account.
   db.shop.grants=[];db.shop.orders=[];db.shop.prior=[];db.care.files={};
  }
  const rows=prior.data.filter(r=>admin||r.user_id===id);
  const detach=attachLegacy(db,rows,now);
  const url=new URL(request.url);
  if(!writing&&url.pathname.endsWith("/content"))return content(url,commerce.view(db,id,now),sessions.data);
  if(!admin)await syncPortfolio(client,db,id,now);
  if(writing){
   try{
    const buying=body.action==="order"?db.shop.products.find(p=>p.id===body.product):
     body.action==="pay"?db.shop.orders.find(o=>o.user===id&&o.id===body.order&&o.status==="ready")?.snapshot:null;
    if(buying?.service==="budget"&&care.view(db,id,now).budgetState!=="ready")return fail(403,"ابتدا بودجهٔ این بازه را ثبت کنید.");
    if(String(body.action).startsWith("care."))care.act(db,id,body,now);
    else commerce.act(db,id,body,now);
   }catch(e){
    return fail(403,e instanceof Error && /[آ-ی]/.test(e.message)?e.message:"این درخواست مجاز نیست.");
   }
   // A concurrent purchase or revocation invalidates the whole computation.
   detach();
   const update=store.update({payload:db,revision:revision+1}).eq("singleton",true).eq("revision",revision).select("revision");
   if(cloud)update.setHeader("x-pilot-key",process.env.SERVICE_CENTER_TEST_KEY!);
   const saved=await update;
   if(saved.error)return fail(503);
   if(!saved.data.length)continue;
   attachLegacy(db,rows,now);
  }
  const shop=commerce.view(db,id,now);
  const linked=new Set(shop.grants.flatMap(g=>g.webinarIds));
  const webinars=sessions.data.filter(w=>admin||((linked.has(w.id)||enrolled.has(w.id))&&["published","live","ended"].includes(w.status)))
   .map(w=>({id:w.id,title:w.title,startsAt:w.starts_at}));
  const response={id,shop,care:care.view(db,id,now),webinars,standing:rows.filter(r=>r.user_id===user.id).map(r=>({id:r.id,kind:r.kind,starts_at:r.starts_at,expires_at:r.expires_at,revoked_at:r.revoked_at})),profileName:profile.data.full_name};
  if(!admin)for(const grant of shop.grants)for(const resource of grant.resources)resource.url="";
  return json(response);
 }
 return fail(409,"ظرفیت یا سفارش تغییر کرده است. وضعیت را تازه کنید.");
}
export async function GET(req:Request){try{return await handle(req)}catch{return fail(503)}}
export const POST=GET;
