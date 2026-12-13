"use client"

import {useCallback, useEffect, useRef, useState, type FormEvent} from "react"
import Link from "next/link"
import {CalendarDays, BookOpen, MessagesSquare, RefreshCw, ReceiptText} from "lucide-react"
import {formatJalali, formatTehranClock, formatToman, toPersianDigits as fa} from "@/lib/format"
import type {Product, Grant, ShopView, Order} from "@/lab/pilot/commerce.mjs"
import s from "./ServiceCenter.module.css"

import type {CareView as Care,CareCase as Review,PortfolioFile as Snapshot} from '@/lab/pilot/care.mjs'
type Webinar={id:string;title:string;startsAt:string}
type View={id:string;shop:ShopView;care:Care;webinars:Webinar[];standing:{id:string;kind:string;starts_at:string;expires_at:string;revoked_at:string|null}[];profileName?:string}
type Send=(body?:Record<string,unknown>,target?:string)=>Promise<boolean>
const levels:Record<string,string>={none:"بدون دوره",group:"گروهی",plus:"گروهی با بررسی شخصی"}
const services:Record<string,string>={portfolio:"بررسی سبد",budget:"بررسی بودجه",none:"بدون بررسی اختصاصی"}
const states:Record<string,string>={manual:"بررسی دستی",ready:"آماده پرداخت",pending:"در انتظار پاسخ",paid:"فعال شد",check:"نیاز به فعال‌سازی",wait:"فهرست انتظار"}
const cases:Record<string,string>={pending:"در صف بررسی",reviewing:"در حال بررسی",draft:"پیش‌نویس آماده",approved:"تأیید آرش",published:"پاسخ منتشر شد",revoked:"رضایت لغو شد",expired:"حق منقضی شد"}
const time=(v:string|number)=>formatJalali(v)+"، "+formatTehranClock(v)
const inputTime=(v?:number|null)=>v==null?"":new Date(v+210*60000).toISOString().slice(0,16)
const options=(items:Record<string,string>)=>Object.entries(items).map(([v,t])=><option key={v} value={v}>{t}</option>)
function amount(key:string,title:string,value?:number|null,max=10000,min=0,required=true){
 return <label>{title}<input type="number" inputMode="numeric" name={key} required={required} min={min} max={max} defaultValue={value??""}/></label>
}
function ProductForm({p,webinars,send}:{p?:Product;webinars:Webinar[];send:Send}){
 const [level,setLevel]=useState(p?.level??"none")
 const fixed=p?.id==="group"||p?.id==="plus"
 const [rows,setRows]=useState(()=>p?.resources?.map((_,i)=>String(i))??[])
 const missing=p?.webinarIds?.filter(id=>!webinars.some(w=>w.id===id))
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  const form=e.currentTarget,d=new FormData(form)
  const number=(k:string)=>d.get(k)?Number(d.get(k)):null
  const at=(k:string)=>d.get(k)?Date.parse(d.get(k)+"+03:30"):null
  const product={
   id:p?.id,version:p?.version,title:d.get("title"),price:number("price"),description:d.get("description"),
   level,months:number("months")??0,service:d.get("service")??"none",limit:number("limit"),days:number("days"),
   responseHours:number("responseHours"),followups:number("followups"),courseCapacity:number("courseCapacity"),
   reviewCapacity:number("reviewCapacity"),startsAt:at("startsAt"),endsAt:at("endsAt"),renewal:d.has("renewal"),
   upgrade:d.has("upgrade"),archived:d.has("archived"),webinarIds:d.getAll("webinar"),
   resources:rows.map(k=>({title:d.get("title"+k),url:d.get("url"+k),archive:d.has("archive"+k)}))
  }
  if(await send({action:"save",product},"products")&&!p){
   form.reset();setRows([]);setLevel("none");form.closest("details")?.removeAttribute("open")
  }
 }
 return <details className={s.card}>
  <summary>{p?<>{p.title} · نسخهٔ {fa(p.version)} {p.archived?" · بایگانی":""}</>:"＋ تعریف بستهٔ مشاوره"}</summary>
  <form onSubmit={save}>
   <div className={s.fields}>
    <label>عنوان<input name="title" defaultValue={p?.title} required maxLength={90}/></label>
    {amount("price","قیمت آزمایشی به تومان",p?.price,1e9,1)}
   </div>
   <label>شرح خدمات<textarea name="description" maxLength={1200} defaultValue={p?.description}/></label>
   <div className={s.fields}>
    {fixed?<><p>{levels[level]} · مدت مشترک هر دو سطح برای خریدهای جدید</p>{amount("months","اعتبار دوره به ماه",p?.months,12,1)}</>:<>
     <label>دورهٔ پیوست<select value={level} name="level" onChange={e=>setLevel(e.target.value as Product["level"])}>{options(levels)}</select></label>
     {level!=="none"&&amount("months","مدت دوره به ماه",p?.months||null,12,1)}
    </>}
    {level!=="none"&&amount("courseCapacity","ظرفیت دوره در بسته",p?.courseCapacity,10000,0,false)}
    {p?.id!=="group"&&<>
     <label>نوع بررسی<select name="service" defaultValue={p?.service}>{options({portfolio:services.portfolio,budget:services.budget})}</select></label>
     {amount("limit","تعداد بررسی",p?.limit,100,1)}
     {amount("days","مهلت استفاده به روز",p?.days,365,1)}
     {amount("followups","پرسش تکمیلی برای هر بررسی",p?.followups,50)}
     {amount("responseHours","مهلت پاسخ به ساعت",p?.responseHours,8760,1,false)}
     {amount("reviewCapacity","ظرفیت بررسی در بسته",p?.reviewCapacity,10000,0,false)}
    </>}
   </div>
   <p>ظرفیت خالی تابع سقف کل است. مهلت پاسخ خالی تعهد زمانی ایجاد نمی‌کند. پیوست دوره تعداد بررسی را تغییر نمی‌دهد.</p>
   <div className={s.fields}>
    <label>آغاز فروش (میلادی، تهران)<input dir="ltr" type="datetime-local" name="startsAt" defaultValue={inputTime(p?.startsAt)}/></label>
    <label>پایان فروش (میلادی، تهران)<input dir="ltr" type="datetime-local" name="endsAt" defaultValue={inputTime(p?.endsAt)}/></label>
   </div>
   <h3>جلسه و منابع</h3>
   {webinars.map(w=><label key={w.id}><input type="checkbox" name="webinar" value={w.id} defaultChecked={p?.webinarIds?.includes(w.id)}/> {w.title} · {time(w.startsAt)}</label>)}
   {missing?.map(id=><label key={id}><input type="checkbox" defaultChecked name="webinar" value={id}/> وبینار قبلی · {id}</label>)}
   <Link href="/admin/webinars">مدیریت وبینارها ←</Link>
   {rows.map(k=>{
    const item=p?.resources?.[Number(k)]
    return <div key={k} className={s.fields}>
     <label>عنوان منبع<input name={"title"+k} defaultValue={item?.title} required maxLength={160}/></label>
     <label>نشانی داخلی یا HTTPS<input name={"url"+k} dir="ltr" defaultValue={item?.url} required maxLength={2048}/></label>
     <label><input type="checkbox" name={"archive"+k} defaultChecked={item?.archive}/> آرشیو جلسه</label>
     <button type="button" className={s.alt} onClick={()=>setRows(rows.filter(r=>r!==k))}>حذف منبع</button>
    </div>
   })}
   <div><button type="button" disabled={rows.length>=50} className={s.alt} onClick={()=>setRows([...rows,crypto.randomUUID()])}>＋ افزودن منبع</button></div>
   <div className={s.row}>
    <label><input name="renewal" type="checkbox" defaultChecked={p?.renewal}/> درخواست تمدید</label>
    <label><input name="upgrade" type="checkbox" defaultChecked={p?.upgrade}/> درخواست ارتقا</label>
    <label><input name="archived" type="checkbox" defaultChecked={p?.archived}/> توقف عرضه و بایگانی</label>
   </div>
   <p>تمدید و ارتقا با بررسی دستی انجام می‌شوند. تغییرات بسته روی خرید قبلی اثر ندارند.</p>
   <button>ذخیرهٔ بسته</button>
  </form>
 </details>
}

function Receipt({o,admin,send}:{o:Order;admin:boolean;send:Send}){
 const pay=(mode:string)=>send({action:"pay",mode,order:o.id},mode==="normal"?"rights":"orders")
 return <article className={s.card}>
  <div className={s.row}><h3>{o.title}</h3><span>{states[o.status]}</span></div>
  <small>{admin&&<>عضو <bdi>{o.user}</bdi> · </>}{time(o.createdAt)} · نسخهٔ {fa(o.version)} · رسید <bdi>{o.id}</bdi></small>
  {o.snapshot.description&&<p>{o.snapshot.description}</p>}
  <p>{fa(o.terms)}</p>
  {o.status==="manual"?<>
   <p>تا تعیین مبلغ و تعهد، دسترسی قبلی محفوظ است.</p>
   {admin&&<form onSubmit={e=>{
    e.preventDefault()
    const d=new FormData(e.currentTarget)
    void send({action:"resolve",order:o.id,terms:d.get("terms"),price:Number(d.get("price"))})
   }}>
    {amount("price","مبلغ نهایی آزمایشی به تومان",null,1e9,1)}
    <label>تعهد نهایی با حفظ دورهٔ قبلی<textarea name="terms" maxLength={300} required/></label>
    <button>ثبت برای بازبینی عضو</button>
   </form>}
  </>:o.status==="wait"?<p>بدون کسر مبلغ یا سهمیه</p>:<strong>{formatToman(o.price)} آزمایشی</strong>}
  {!admin&&o.status==="ready"&&<>
   <div><button onClick={()=>pay("normal")}>تأیید شرایط و پرداخت آزمایشی</button></div>
   <details><summary>آزمون اختلال پرداخت</summary>
    <div className={s.row}><button className={s.alt} onClick={()=>pay("late")}>پاسخ دیررس</button>
    <button className={s.alt} onClick={()=>pay("fail")}>خطای فعال‌سازی</button></div>
   </details>
  </>}
  {["check","pending"].includes(o.status)&&<>
   <p>دوباره پرداخت نکنید.</p>
   {!admin&&<button onClick={()=>send({action:"reconcile",order:o.id},"rights")}>پیگیری و تطبیق رسید</button>}
  </>}
 </article>
}
function Positions({file}:{file:Snapshot}){
 return <><p>نسخهٔ {fa(file.version)} · {time(file.asOf)}</p>
  {file.positions.map((p,i)=><div className={s.row} key={i}>
   <b>{p.title}</b><span>{p.quantity==null?"مقدار کل نامشخص":"مقدار کل "+p.quantity.toLocaleString("fa-IR",{maximumSignificantDigits:17})+" "+p.unit}</span>
   <small>{p.asOf?formatJalali(p.asOf):"تاریخ نامشخص"}</small>
  </div>)}</>
}
function ReviewForm({care,send}:{care:Care;send:Send}){
 const {file,review}=care
 const token=useRef("")
 const eligible=review&&review.limit>review.used
 return <article className={s.card}>
  <Link href="/dashboard/holdings">مشاهده و ویرایش دفتر مالی ←</Link>
  {care.fileState==="error"?<p>دریافت پرونده ناموفق بود. صفحه را تازه کنید.</p>:!file?<p>ابتدا اطلاعات دارایی‌ها را در دفتر مالی ثبت کنید.</p>:<>
   <Positions file={file}/>
   {eligible&&<form onSubmit={e=>{
    e.preventDefault()
    token.current||=crypto.randomUUID()
    void send({action:"care.request",version:file.version,holdingsVersionId:file.holdingsVersionId,reviewId:review.id,token:token.current,consent:true},"care")
   }}>
    <h3>{services[review.service]} · {fa(review.limit-review.used)} بررسی باقی مانده</h3>
    <label><input type="checkbox" required name="consent"/> رضایت می‌دهم آرش برای این بررسی فقط نام، مقدار کل، واحد و تاریخ دارایی‌های بالا را در نسخهٔ {fa(file.version)} ببیند.</label>
    <button>ارسال درخواست و مصرف یک سهمیه</button>
   </form>}
  </>}
  {!eligible&&<p>سهمیهٔ فعالی برای درخواست جدید ندارید. ویرایش دفتر مالی همچنان ممکن است.</p>}
 </article>
}
function ReviewCard({c,admin,send}:{c:Review;admin:boolean;send:Send}){
 function act(action:string,text?:string,index?:number){
  return send({action:"care."+action,caseId:c.id,text,index},"care")
 }
 function write(action:string,label:string,index?:number){
  return <form onSubmit={async e=>{
   e.preventDefault()
   const f=e.currentTarget
   if(await act(action,String(new FormData(f).get("text")),index))f.reset()
  }}><label>{label}<textarea name="text" required maxLength={500}/></label>
  <button>{action==="draft"?"ذخیرهٔ پیش‌نویس":"ارسال"}</button></form>
 }
 return <article className={s.card}>
  <div className={s.row}><h3>{services[c.service]}</h3><span>{cases[c.state]}</span></div>
  {admin&&<small>عضو <bdi>{c.owner}</bdi></small>}
  {!c.file?<p>نسخهٔ {fa(c.version)}</p>:<>
   <Positions file={c.file}/>
   {c.answer&&<p className={s.note}>{c.answer}</p>}
   {admin&&<>
    {c.state==="pending"&&<button onClick={()=>act("start")}>شروع زمان‌سنج بررسی</button>}
    {c.state==="reviewing"&&write("draft","پاسخ آزمایشی")}
    {c.state==="draft"&&<button onClick={()=>act("approve")}>تأیید آرش</button>}
    {c.state==="approved"&&<button onClick={()=>act("publish")}>ارسال پاسخ به عضو</button>}
   </>}
   {c.state==="published"&&c.questions&&c.followups!=null&&<>
    {admin&&c.durationMs!=null&&<p>زمان بررسی تا انتشار · {fa(c.durationMs/1000)} ثانیه</p>}
    <p>پرسش تکمیلی · {fa(c.questions.length)} از {fa(c.followups)}</p>
    {c.questions.map((q,i)=><div key={i}><p>{q.text}</p>
     {q.reply?<p className={s.note}>{q.reply}</p>:admin?write("reply","پاسخ تکمیلی",i):<small>منتظر پاسخ آرش</small>}</div>)}
    {!admin&&c.questions.length<c.followups&&c.questions.every(q=>q.reply)&&write("follow","پرسش تکمیلی")}
   </>}
   {!admin&&<button className={s.alt} onClick={()=>act("revoke")}>لغو رضایت و قطع دسترسی مشاور</button>}
  </>}
 </article>
}


function Service({g,view,send}:{g:Grant;view:View;send:Send}){
 const p=view.shop.products.find(item=>item.id===g.product&&!item.closed)
 return <article className={s.card}>
  <h3>{g.kind==="course"?"دورهٔ "+levels[g.level]:services[g.service]}</h3>
  <p>{g.source} · نسخهٔ {fa(g.version)}</p>
  <small>از {formatJalali(g.starts)} تا {time(g.expires)} · {fa(Math.max(0,Math.ceil((g.expires-Date.now())/86400000)))} روز مانده</small>
  {g.kind==="review"&&<>
   <p>{fa(g.used)} مصرف شده · {fa(g.limit-g.used)} از {fa(g.limit)} بررسی مانده · {fa(g.followups)} پرسش تکمیلی برای هر بررسی</p>
   {g.responseHours&&<p>مهلت پاسخ آزمایشی · {fa(g.responseHours)} ساعت</p>}
   <a href="#care">مشاهدهٔ پرونده و درخواست ←</a>
  </>}
  {g.webinarIds.map(id=>{
   const w=view.webinars.find(v=>v.id===id)
   return <div key={id}><Link href="/webinars">{w?w.title+" · "+time(w.startsAt):"مشاهدهٔ وبینارها"} ←</Link></div>
  })}
  {g.resources.map((r,i)=><div key={i}><a href={r.url} target="_blank" rel="noopener noreferrer">{r.archive?"آرشیو":"منبع"} · {r.title} ↗</a></div>)}
  <div className={s.row}>
   {p?.renewal&&<button className={s.alt} onClick={()=>send({action:"renew",product:p.id},"orders")}>درخواست تمدید</button>}
   {p?.upgrade&&<button className={s.alt} onClick={()=>send({action:"upgrade",product:p.id},"orders")}>درخواست ارتقا</button>}
  </div>
 </article>
}
function Offer({p,shop,send}:{p:Product;shop:ShopView;send:Send}){
 const existing=shop.orders.find(o=>o.product===p.id&&o.status!=="paid"&&(o.status!=="wait"||p.full))
 return <article className={s.card}>
  <h3>{p.title}</h3>
  <strong>{formatToman(p.price)} آزمایشی</strong>
  <p>{p.description}</p>
  <p>{p.level==="none"?"بدون دوره":fa(p.months)+" ماه دورهٔ "+levels[p.level]}</p>
  <p>{p.service==="none"?services.none:fa(p.limit)+" "+services[p.service]+" در "+fa(p.days)+" روز · "+fa(p.followups)+" پرسش تکمیلی برای هر بررسی"}</p>
  {p.responseHours&&<p>مهلت پاسخ آزمایشی · {fa(p.responseHours)} ساعت</p>}
  {p.startsAt!=null&&<small>آغاز فروش · {time(p.startsAt)} </small>}
  {p.endsAt!=null&&<small>پایان فروش · {time(p.endsAt)}</small>}
  {existing?<a href="#orders">پیگیری سفارش ←</a>:p.closed?<p>خارج از زمان فروش</p>:p.id==="group"&&shop.rights.course?<a href="#rights">این دوره را دارید</a>:<>
   {p.full&&<p className={s.note}>ظرفیت {p.fullCourse?"دوره":"بررسی"} تکمیل است. انتظار رایگان است و نوبت را تضمین نمی‌کند.</p>}
   <button onClick={()=>send({action:p.full?"wait":"order",product:p.id},"orders")}>{p.full?"انتظار رایگان":"بررسی پیش از پرداخت"}</button>
  </>}
 </article>
}
export function ServiceCenter({admin}:{admin:boolean}){
 const [view,setView]=useState<View|null>(null)
 const [error,setError]=useState("")
 const [notice,setNotice]=useState("")
 const [busy,setBusy]=useState(false)
 const [revision,setRevision]=useState(0)
 const lock=useRef(false)
 const send=useCallback<Send>(async(body,target)=>{
  if(lock.current)return false
  lock.current=true;setBusy(true);setError("");setNotice("")
  try{
   const res=await fetch("/api/service-center",{cache:"no-store",...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})})
   const data=await res.json()
   if(!res.ok||!data.shop||!data.care||admin!==(data.id==="admin")){
    if(res.status===401||!body)setView(null)
    setError(typeof data.error==="string"?data.error:"دریافت خدمات ناموفق بود.")
    return false
   }
   setView(data)
   if(body?.action==="save")setNotice("نسخهٔ جدید بسته ذخیره شد.")
   if(body?.action==="capacity")setNotice("ظرفیت آزمایشی به‌روز شد.")
   if(!body||body.action==="care.request")setRevision(v=>v+1)
   if(target)requestAnimationFrame(()=>document.getElementById(target)?.scrollIntoView())
   return true
  }catch{
   setError("ارتباط برقرار نشد. پیش از پرداخت مجدد، وضعیت سفارش را تازه کنید.")
   return false
  }finally{lock.current=false;setBusy(false)}
 },[admin])
 useEffect(()=>{void send()},[send])
 const shop=view?.shop,care=view?.care
 const plus=shop?.products.find(p=>p.id==="plus"),group=shop?.products.find(p=>p.id==="group")
 return <div className={s.root} dir="rtl">
  <div className={s.hero}>
   <small>{view?.profileName ? view.profileName+" · " : ""}پیش‌نمایش خصوصی</small>
   <div className={s.row}>
    <h1>{admin?"مدیریت خدمات":"خدمات من"}</h1>
    <button className={s.alt} disabled={busy} onClick={()=>send()}><RefreshCw size={17}/> تازه‌سازی</button>
   </div>
   <p>مبلغ، ظرفیت و پرداخت آزمایشی‌اند. هیچ وجهی دریافت نمی‌شود.</p>
  </div>
  {error&&<p role="alert" className={s.alert}>{error} <button className={s.alt} onClick={()=>send()}>دریافت دوباره</button></p>}
  {busy&&<p role="status">در حال دریافت خدمات…</p>}
  {view&&shop&&care&&<fieldset disabled={busy}>
   <nav>
    {!admin&&<a href="#rights"><CalendarDays/>دسترسی‌ها</a>}
    <a href="#products"><BookOpen/>بسته‌ها</a><a href="#orders"><ReceiptText/>سفارش‌ها</a>
    <a href="#care"><MessagesSquare/>مشاوره</a>
   </nav>
   {!admin&&<section id="rights">
    <h2>دسترسی‌های فعال</h2>
    {!shop.grants.length&&<p>هنوز خدمت فعالی ندارید. <a href="#products">انتخاب بسته ←</a></p>}
    <div className={s.grid}>{shop.grants.map(g=><Service key={g.id} g={g} view={view} send={send}/>)}</div>
    {shop.rights.course&&!shop.rights.review&&<p className={s.note}>این دوره شامل بررسی اختصاصی نیست.</p>}
   </section>}
   {!admin&&<section aria-label="برنامهٔ وبینارها">
    <h2>وبینارهای آیندهٔ من</h2>
    {view.webinars.filter(w=>Date.parse(w.startsAt)>Date.now()).map(w=><p key={w.id}><Link href="/webinars">{w.title} · {time(w.startsAt)} ←</Link></p>)}
    {!view.webinars.some(w=>Date.parse(w.startsAt)>Date.now())&&<p>هنوز وبینار آینده‌ای برای شما ثبت نشده است.</p>}
    {!!view.standing.length&&<details className={s.card}><summary>سوابق دسترسی حساب</summary>
     <p>سهمیهٔ بررسی فقط از تعهد مستند بسته محاسبه می‌شود.</p>
     {view.standing.map(x=><p key={x.id}>{x.kind==="consulting"?"مشاوره":x.kind==="webinar"?"وبینار":"دسترسی دستی"} · {time(x.starts_at)} تا {time(x.expires_at)} {x.revoked_at?"· لغوشده":""}</p>)}
    </details>}
   </section>}
   {shop.prior.map(p=><p className={s.note} key={p.id}>{p.note}</p>)}
   <section id="products">
    <h2>{admin?"مدیریت بسته‌ها":"انتخاب بسته"}</h2>
    {notice&&<p role="status" className={s.note}>{notice}</p>}
    <p>هر دو سطح دوره شامل {shop.shared.join(" و ")} هستند.</p>
    {admin?<>
     <ProductForm webinars={view.webinars} send={send}/>
     {shop.products.map(p=><ProductForm key={p.id+p.version} p={p} webinars={view.webinars} send={send}/>)}
     <details className={s.card}><summary>ظرفیت کل آزمایشی</summary>
      <form key={JSON.stringify(shop.capacity)} onSubmit={e=>{
       e.preventDefault()
       const d=new FormData(e.currentTarget)
       void send({action:"capacity",course:Number(d.get("course")),review:Number(d.get("review"))},"products")
      }}>
       <div className={s.fields}>{amount("course","دوره",shop.capacity.course)}{amount("review","بررسی",shop.capacity.review)}</div>
       <button>ثبت ظرفیت</button>
      </form>
     </details>
    </>:<>
     {plus?.fullReview&&group&&!group.full&&!group.closed&&<p className={s.note}>ظرفیت بررسی تکمیل است. سطح گروهی را جداگانه بخرید یا رایگان منتظر سطح بالاتر بمانید. ارتقای خودکار وجود ندارد.</p>}
     <div className={s.grid}>{shop.products.map(p=><Offer key={p.id} p={p} shop={shop} send={send}/>)}</div>
    </>}
   </section>
   <section id="orders">
    <h2>سفارش‌ها و رسیدها</h2>
    {!shop.orders.length&&!shop.requests.length&&<p>هنوز سفارشی ثبت نشده است.</p>}
    {shop.requests.map(r=><p className={s.note} key={r.id}>{admin&&r.user+" · "}{r.title} · درخواست {r.action==="renew"?"تمدید":"ارتقا"} در بررسی دستی · {time(r.createdAt)} · <bdi>{r.id}</bdi></p>)}
    {shop.orders.map(o=><Receipt key={o.id} o={o} send={send} admin={admin}/>)}
   </section>
   <section id="care">
    <h2>{admin?"صف بررسی آرش":"پرونده مالی و مشاوره"}</h2>
    {!admin&&<ReviewForm key={[revision,care.file?.holdingsVersionId,care.review?.id].join(":")} care={care} send={send}/>}
    {admin&&!care.cases.length&&<p>درخواستی با رضایت و حق معتبر وجود ندارد.</p>}
    {care.cases.map(c=><ReviewCard key={c.id} c={c} send={send} admin={admin}/>)}
   </section>
  </fieldset>}
 </div>
}
export default ServiceCenter

