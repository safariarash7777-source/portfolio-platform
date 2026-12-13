import { createClient as isolatedClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { servicesEnabled } from "@/lib/service-center/enabled";
import { syncPortfolio } from "@/lib/service-center/portfolio";
import * as commerce from "@/lab/pilot/commerce.mjs";
import * as care from "@/lab/pilot/care.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const json = (body:unknown,status=200) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const fail = (status:number,error="دریافت خدمات ممکن نشد. دوباره تلاش کنید.")=>json({error},status);

async function handle(request:Request) {
 if(!servicesEnabled())return fail(404,"این محیط فعال نیست.");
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
  client.from("webinars").select("id,title,starts_at,status").order("starts_at"),
  client.from("webinar_registrations").select("webinar_id").eq("user_id",user.id).in("payment_status",["free","paid"]),
  client.from("entitlements").select("id,kind,starts_at,expires_at,revoked_at").eq("user_id",user.id)
 ]);
 if(sessions.error||registrations.error||prior.error)return fail(503);
 const enrolled=new Set(registrations.data.map(r=>r.webinar_id));
 // Only the test aggregate uses a server credential. All identity, holdings and
 // entitlement queries above and below use the original session under RLS.
 const store=isolatedClient(process.env.SERVICE_CENTER_TEST_URL!,process.env.SERVICE_CENTER_TEST_KEY!,{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
 }).from("service_center_preview");
 for(let attempt=0;attempt<5;attempt++){
  const result=await store.select("revision,payload").eq("singleton",true).single();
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
  if(!admin)await syncPortfolio(client,db,id,now);
  if(writing){
   try{
    if(String(body.action).startsWith("care."))care.act(db,id,body,now);
    else commerce.act(db,id,body,now);
   }catch(e){
    return fail(403,e instanceof Error && /[آ-ی]/.test(e.message)?e.message:"این درخواست مجاز نیست.");
   }
   // A concurrent purchase or revocation invalidates the whole computation.
   const saved=await store.update({payload:db,revision:revision+1}).eq("singleton",true).eq("revision",revision).select("revision");
   if(saved.error)return fail(503);
   if(!saved.data.length)continue;
  }
  const shop=commerce.view(db,id,now);
  const linked=new Set(shop.grants.flatMap(g=>g.webinarIds));
  const webinars=sessions.data.filter(w=>admin||((linked.has(w.id)||enrolled.has(w.id))&&["published","live","ended"].includes(w.status)))
   .map(w=>({id:w.id,title:w.title,startsAt:w.starts_at}));
  return json({id,shop,care:care.view(db,id,now),webinars,standing:prior.data,profileName:profile.data.full_name});
 }
 return fail(409,"ظرفیت یا سفارش تغییر کرده است. وضعیت را تازه کنید.");
}
export async function GET(req:Request){try{return await handle(req)}catch{return fail(503)}}
export const POST=GET;
