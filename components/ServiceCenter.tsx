"use client"

import {useCallback, useEffect, useRef, useState, type FormEvent} from "react"
import Link from "next/link"
import MemberLogout from "@/components/dashboard/MemberLogout"
import {CalendarDays, BookOpen, MessagesSquare, RefreshCw, ReceiptText} from "lucide-react"
import {formatJalali, formatTehranClock, formatToman, toPersianDigits as fa} from "@/lib/format"
import type {Product, Grant, ShopView, Order, ManualRequest} from "@/lab/pilot/commerce.mjs"
import s from "./ServiceCenter.module.css"

import type {CareView as Care,CareCase as Review,BudgetFile,PortfolioFile as Snapshot} from '@/lab/pilot/care.mjs'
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
function ProductForm({p,webinars,send,conflict}:{conflict?:boolean;p?:Product;webinars:Webinar[];send:Send}){
 const [level,setLevel]=useState(p?.level??"none")
 const fixed=p?.id==="group"||p?.id==="plus"
 const shared=fixed||level==="none"
 const independent=fixed||p?.level==="none"?p:undefined
 const [rows,setRows]=useState(()=>independent?.resources?.map((_,i)=>String(i))??[])
 const missing=independent?.webinarIds?.filter(id=>!webinars.some(w=>w.id===id))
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
   upgrade:d.has("upgrade"),archived:d.has("archived"),courseId:level==="none"?null:"main",
   confirmConflict:d.has("confirmConflict"),
   ...(shared?{webinarIds:d.getAll("webinar"),
   resources:rows.map(k=>({title:d.get("title"+k),url:d.get("url"+k),archive:d.has("archive"+k)}))}:{})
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
     <label>دورهٔ پیوست و سطح<select value={level} name="level" onChange={e=>setLevel(e.target.value as Product["level"])}>{options({none:levels.none,group:"دورهٔ اصلی · "+levels.group,plus:"دورهٔ اصلی · "+levels.plus})}</select></label>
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
   {conflict&&!fixed&&p&&p.level!=="none"&&<div className={s.note}>
    <strong>محتوای قبلی بسته برای مقایسه</strong>
    {p.webinarIds?.map(id=><p key={id}>{webinars.find(w=>w.id===id)?.title} · <bdi>{id}</bdi></p>)}
    {p.resources?.map((r,i)=><p key={i}>{r.archive?"آرشیو":"منبع"} · {r.title} · <bdi>{r.url}</bdi></p>)}
    {!p.webinarIds?.length&&!p.resources?.length&&<p>محتوای جدا ثبت نشده است.</p>}
   </div>}
   {!shared?<p className={s.note}>جلسه‌ها، منابع و آرشیو دورهٔ اصلی از تعریف مشترک هر دو سطح دریافت می‌شوند.</p>:<>
   <h3>{fixed?"جلسه، منابع و آرشیو مشترک دورهٔ اصلی":"جلسه و منابع مشاوره"}</h3>
   {fixed&&<p>نسخهٔ {fa(p?.courseVersion??1)} · این بخش برای هر دو سطح و مشاوره‌های پیوست‌دار به‌روزرسانی می‌شود.</p>}
   {fixed&&conflict&&<label className={s.note}><input type="checkbox" name="confirmConflict" required/> محتوای سطح‌ها و بسته‌های پیوست‌دار را مقایسه کردم. برای سفارش‌های آینده، محتوای همین فرم مبنای هر دو سطح باشد. خریدهای پیشین بدون تغییر می‌مانند.</label>}
   {webinars.map(w=><label key={w.id}><input type="checkbox" name="webinar" value={w.id} defaultChecked={independent?.webinarIds?.includes(w.id)}/> {w.title} · {time(w.startsAt)}</label>)}
   {missing?.map(id=><label key={id}><input type="checkbox" defaultChecked name="webinar" value={id}/> وبینار قبلی · {id}</label>)}
   {process.env.NEXT_PUBLIC_PILOT_562 !== "isolated" && <Link href="/admin/webinars">مدیریت وبینارها ←</Link>}
   {rows.map(k=>{
    const item=independent?.resources?.[Number(k)]
    return <div key={k} className={s.fields}>
     <label>عنوان منبع<input name={"title"+k} defaultValue={item?.title} required maxLength={160}/></label>
     <label>نشانی داخلی یا HTTPS<input name={"url"+k} dir="ltr" defaultValue={item?.url} required maxLength={2048}/></label>
     <label><input type="checkbox" name={"archive"+k} defaultChecked={item?.archive}/> آرشیو جلسه</label>
     <button type="button" className={s.alt} onClick={()=>setRows(rows.filter(r=>r!==k))}>حذف منبع</button>
    </div>
   })}
   <div><button type="button" disabled={rows.length>=50} className={s.alt} onClick={()=>setRows([...rows,crypto.randomUUID()])}>＋ افزودن منبع</button></div>
   </>}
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

function Decision({request:r,admin,send}:{request:ManualRequest;admin:boolean;send:Send}){
 return <article className={s.card} id={"request-"+r.id} tabIndex={-1}>
  <h3>{r.title} · درخواست {r.action==="renew"?"تمدید":"ارتقا"}</h3>
  <small>{admin&&<>عضو <bdi>{r.user}</bdi> · </>}{time(r.createdAt)} · <bdi>{r.id}</bdi></small>
  <p>این درخواست دسترسی قبلی را تغییر نمی‌دهد.</p>
  {r.status==="manual"?admin?<form onSubmit={e=>{
   e.preventDefault()
   const d=new FormData(e.currentTarget)
   void send({action:"decide",request:r.id,decision:d.get("decision"),reason:d.get("reason"),terms:d.get("terms")},"request-"+r.id)
  }}>
   <label>تصمیم مدیر<select name="decision" defaultValue="" required><option disabled value="">انتخاب کنید</option><option value="approved">تأیید</option><option value="rejected">رد</option></select></label>
   <label>دلیل تصمیم<textarea required name="reason" maxLength={500}/></label>
   <label>شرایط نهایی<textarea required name="terms" maxLength={500}/></label>
   <button>ثبت تصمیم و نمایش به عضو</button>
  </form>:<p>در بررسی دستی</p>:<>
   <p className={s.note}>{r.status==="approved"?"تأیید شد":"رد شد"} {r.decidedAt&&time(r.decidedAt)}</p>
   <p>دلیل · {r.reason}</p><p>شرایط نهایی · {r.terms}</p>
  </>}
 </article>
}
function Receipt({o,admin,send}:{o:Order;admin:boolean;send:Send}){
 const pay=(mode:string)=>send({action:"pay",mode,order:o.id},mode==="normal"?"rights":"orders")
 return <article className={s.card} id={"receipt-"+o.id} tabIndex={-1}>
  <div className={s.row}><h3>{o.title}</h3><span className={s.state} data-complete={o.status==="paid"}>{states[o.status]}</span></div>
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
   <p className={s.note}>دوباره پرداخت نکنید. با کد رسید بالا، نتیجهٔ همین پرداخت را پیگیری کنید.</p>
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
function Budget({file}:{file:BudgetFile}){
 const money=(value:number|null)=>value==null?"نامشخص":formatToman(value)
 return <>
  <p>نسخهٔ {fa(file.version)} · {time(file.asOf)}</p>
  <p>از {formatJalali(file.startOn)} تا {formatJalali(file.endOn)}</p>
  {([file.planned,file.actual]).map((lane,i)=><div key={i} className={s.line}>
   <b>{i?"عملکرد":"برنامه"}</b>
   {!lane.complete&&<small>ناقص · فقط جمع مبالغ معلوم نمایش داده می‌شود.</small>}
   <div className={s.row}><span>درآمد · {money(lane.income)}</span><span>هزینه · {money(lane.expense)}</span></div>
  </div>)}
 </>
}
function RequestForm({review,care,send}:{review:Grant;care:Care;send:Send}){
 const {file,budget}=care
 const token=useRef("")
 const financial=review.service==="budget"
 const state=financial?care.budgetState:care.fileState
 const details=financial&&budget?{version:budget.version,cashFlowVersionId:budget.cashFlowVersionId,budgetConsent:true}:
  !financial&&file?{version:file.version,holdingsVersionId:file.holdingsVersionId,consent:true}:null
 return <article className={s.card}>
  <h3>{services[review.service]} · {fa(review.limit-review.used)} بررسی باقی مانده</h3>
  <small>{review.source} · تا {time(review.expires)}</small>
  {state==="error"?<p>دریافت پرونده ناموفق بود. صفحه را تازه کنید.</p>:!details?<p>{financial?"ابتدا بودجهٔ این دوره را در دفتر مالی تکمیل کنید.":"ابتدا اطلاعات دارایی‌ها را در دفتر مالی ثبت کنید."}</p>:<>
   {financial&&budget?<Budget file={budget}/>:file&&<Positions file={file}/>}
   <form onSubmit={e=>{
    e.preventDefault()
    token.current||=crypto.randomUUID()
    void send({action:"care.request",...details,reviewId:review.id,token:token.current},"care")
   }}>
    {financial?<label><input type="checkbox" required name="budgetConsent"/> رضایت می‌دهم آرش فقط بازه و جمع درآمد و هزینهٔ برنامه و عملکرد بالا را با وضعیت کامل‌بودن آن‌ها در نسخهٔ {fa(details.version)} بودجه ببیند. دارایی‌ها در این درخواست ارسال نمی‌شوند.</label>:
    <label><input type="checkbox" required name="consent"/> رضایت می‌دهم آرش برای این بررسی فقط نام، مقدار کل، واحد و تاریخ دارایی‌های بالا را در نسخهٔ {fa(details.version)} ببیند.</label>}
    <button>ارسال درخواست و مصرف یک سهمیه</button>
   </form>
  </>}
 </article>
}
function ReviewForm({care,send}:{care:Care;send:Send}){
 const reviews=(care.reviews??(care.review?[care.review]:[])).filter(r=>r.limit>r.used)
 return <>
  <div className={s.row}><Link href="/dashboard/holdings">مشاهده و ویرایش دارایی‌ها ←</Link>
  <Link href="/dashboard/cashflow">دفتر مالی و بودجه ←</Link></div>
  {!reviews.length&&<p>سهمیهٔ فعالی برای درخواست جدید ندارید. ویرایش دفتر مالی همچنان ممکن است.</p>}
  {reviews.map(review=><RequestForm key={[review.id,review.used,care.file?.holdingsVersionId,care.budget?.cashFlowVersionId].join(":")} review={review} care={care} send={send}/>)}
 </>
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
 return <article className={s.card} id={"case-"+c.id} tabIndex={-1}>
  <div className={s.row}><h3>{services[c.service]}</h3><span className={s.state} data-complete={c.state==="published"}>{cases[c.state]}</span></div>
  {admin&&<small>عضو <bdi>{c.owner}</bdi></small>}
  {!c.file&&!c.budget?<p>نسخهٔ {fa(c.version)}</p>:<>
   {c.budget?<Budget file={c.budget}/>:c.file&&<Positions file={c.file}/>}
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


function destination(g:Grant,kind:"resource"|"webinar",index:number){
 return "/api/service-center/content?"+new URLSearchParams({grant:g.id,kind,index:String(index)})
}
function Service({g,view,send}:{g:Grant;view:View;send:Send}){
 const p=view.shop.products.find(item=>item.id===g.product&&!item.closed)
 return <article className={s.card}>
  <h3>{g.kind==="course"?"دورهٔ "+levels[g.level]:services[g.service]}</h3>
  <p>{g.source} · نسخهٔ {fa(g.version)}{g.courseVersion!=null&&" · نسخهٔ محتوای دوره "+fa(g.courseVersion)}</p>
  <small>از {formatJalali(g.starts)} تا {time(g.expires)} · {fa(Math.max(0,Math.ceil((g.expires-Date.now())/86400000)))} روز مانده</small>
  {g.kind==="review"&&<>
   <p>{fa(g.used)} مصرف شده · {fa(g.limit-g.used)} از {fa(g.limit)} بررسی مانده · {fa(g.followups)} پرسش تکمیلی برای هر بررسی</p>
   {g.responseHours&&<p>مهلت پاسخ آزمایشی · {fa(g.responseHours)} ساعت</p>}
   <a href="#care">مشاهدهٔ پرونده و درخواست ←</a>
  </>}
  {g.webinarIds.map((id,index)=>{
   const w=view.webinars.find(v=>v.id===id)
   return <div key={id}><a href={destination(g,"webinar",index)}>{w?"ورود به "+w.title+" · "+time(w.startsAt):"ورود به جلسه"} ←</a></div>
  })}
  {g.resources.map((r,i)=><div key={i}><a href={destination(g,"resource",i)} target="_blank" rel="noopener noreferrer">{r.archive?"آرشیو":"منبع"} · {r.title} ↗</a></div>)}
  <div className={s.row}>
   {p?.renewal&&!view.shop.requests.some(r=>r.product===p.id&&r.action==="renew"&&r.grant===g.id)&&<button className={s.alt} onClick={()=>send({action:"renew",product:p.id},"orders")}>درخواست تمدید</button>}
   {p?.upgrade&&!view.shop.requests.some(r=>r.product===p.id&&r.action==="upgrade"&&r.grant===g.id)&&<button className={s.alt} onClick={()=>send({action:"upgrade",product:p.id},"orders")}>درخواست ارتقا</button>}
  </div>
 </article>
}
function Offer({p,shop,send,budgetReady}:{budgetReady:boolean;p:Product;shop:ShopView;send:Send}){
 const owned=shop.grants.some(g=>g.product===p.id||
  (g.kind==="course"&&["group","plus"].includes(p.id))||
  (g.kind==="review"&&g.used<g.limit&&p.level==="none"&&p.service===g.service))
 if(owned)return null
 const existing=shop.orders.find(o=>o.product===p.id&&o.status!=="paid"&&(o.status!=="wait"||p.full))
 return <article className={s.card}>
  <h3>{p.title}</h3>
  <strong>{formatToman(p.price)} آزمایشی</strong>
  <p>{p.description}</p>
  <p>{p.level==="none"?"بدون دوره":fa(p.months)+" ماه دورهٔ اصلی · "+levels[p.level]}</p>
  {shop.rights.course&&p.level!=="none"&&<p className={s.note}>این دوره را دارید. تعهد مشاوره و مبلغ پیش از پرداخت جداگانه بررسی می‌شوند.</p>}
  <p>{p.service==="none"?services.none:fa(p.limit)+" "+services[p.service]+" در "+fa(p.days)+" روز · "+fa(p.followups)+" پرسش تکمیلی برای هر بررسی"}</p>
  {p.responseHours&&<p>مهلت پاسخ آزمایشی · {fa(p.responseHours)} ساعت</p>}
  {p.startsAt!=null&&<small>آغاز فروش · {time(p.startsAt)} </small>}
  {p.endsAt!=null&&<small>پایان فروش · {time(p.endsAt)}</small>}
  {existing?<a href={"#receipt-"+existing.id}>پیگیری سفارش ←</a>:p.closed?<p>خارج از زمان فروش</p>:p.service==="budget"&&!budgetReady?<Link href="/dashboard/cashflow">ابتدا بودجهٔ دوره را در دفتر مالی تکمیل کنید ←</Link>:shop.courseConflict&&p.level!=="none"?<p>محتوای دوره در بررسی است.</p>:<>
   {p.full&&<p className={s.note}>ظرفیت {p.fullCourse?"دوره":"بررسی"} تکمیل است. انتظار رایگان است و نوبت را تضمین نمی‌کند.</p>}
   <button onClick={()=>send({action:p.full?"wait":"order",product:p.id},"orders")}>{p.full?"انتظار رایگان":"بررسی پیش از پرداخت"}</button>
  </>}
 </article>
}
function NextStep({view,admin}:{view:View;admin:boolean}){
 const {shop,care}=view
 const held=shop.orders.find(o=>o.status==="pending"||o.status==="check")
 const manual=shop.orders.find(o=>o.status==="manual")
 const request=shop.requests.find(r=>r.status==="manual")
 const review=care.cases.find(c=>admin
  ? ["pending","reviewing","draft","approved"].includes(c.state)||c.questions?.some(q=>!q.reply)
  : c.state==="published")
 const ready=shop.orders.find(o=>o.status==="ready")
 const jump=(target:string,description:string,link:string)=><div className={s.next}>
  <span>{description}</span><a href={"#"+target}>{link} ←</a>
 </div>
 if(admin){
  if(manual)return jump("receipt-"+manual.id,"هم‌پوشانی خرید · "+manual.title,"تعیین مبلغ و تعهد")
  if(request)return jump("request-"+request.id,"درخواست "+(request.action==="renew"?"تمدید":"ارتقا")+" · "+request.title,"ثبت تصمیم")
  if(review)return jump("case-"+review.id,"پروندهٔ نیازمند اقدام · "+services[review.service],"ادامهٔ بررسی")
 }else{
  if(held)return jump("receipt-"+held.id,"نتیجهٔ پرداخت هنوز قطعی نیست. دوباره پرداخت نکنید.","پیگیری رسید")
  if(ready)return jump("receipt-"+ready.id,"شرایط سفارش «"+ready.title+"» آماده است.","مرور مبلغ و تعهد")
  if(manual)return jump("receipt-"+manual.id,"مبلغ و تعهد این سفارش در بررسی است. دسترسی قبلی شما برقرار است.","مشاهدهٔ سفارش")
  if(review)return jump("case-"+review.id,"پاسخ مشاور برای "+services[review.service]+" در دسترس است.","مشاهدهٔ پاسخ")
 }
 return null
}

function actionTarget(data:View,body:Record<string,unknown>,fallback?:string){
 const action=body.action
 if(action==="order"||action==="wait"){
  const order=data.shop.orders.find(o=>o.product===body.product&&
   (action==="wait"?o.status==="wait":o.status!=="paid"&&o.status!=="wait"))
  if(order)return "receipt-"+order.id
 }
 if(action==="renew"||action==="upgrade"){
  const r=data.shop.requests.find(r=>r.product===body.product&&r.action===action&&r.status==="manual")
  if(r)return "request-"+r.id
 }
 if(body.order&&fallback!=="rights")return "receipt-"+body.order
 if(action==="care.request"&&data.care.cases[0])return "case-"+data.care.cases[0].id
 if(body.caseId)return "case-"+body.caseId
 return fallback
}

export function ServiceCenter({admin}:{admin:boolean}){
 const [view,setView]=useState<View|null>(null)
 const [error,setError]=useState("")
 const [notice,setNotice]=useState("")
 const [busy,setBusy]=useState(false)
 const [revision,setRevision]=useState(0)
 const lock=useRef(false)
 const scrollTarget=useRef<string|undefined>(undefined)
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
   scrollTarget.current=body?actionTarget(data,body,target):undefined
   setView(data)
   if(body?.action==="save")setNotice("نسخهٔ جدید بسته ذخیره شد.")
   if(body?.action==="capacity")setNotice("ظرفیت آزمایشی به‌روز شد.")
   if(!body||body.action==="care.request")setRevision(v=>v+1)
   return true
  }catch{
   setError("ارتباط برقرار نشد. پیش از پرداخت مجدد، وضعیت سفارش را تازه کنید.")
   return false
  }finally{lock.current=false;setBusy(false)}
 },[admin])
 useEffect(()=>{void send()},[send])
 useEffect(()=>{
  if(!view||!scrollTarget.current)return
  const destination=document.getElementById(scrollTarget.current)
  scrollTarget.current=undefined
  destination?.focus({preventScroll:true})
  destination?.scrollIntoView({block:"start"})
 },[view])
 const shop=view?.shop,care=view?.care
 const plus=shop?.products.find(p=>p.id==="plus"),group=shop?.products.find(p=>p.id==="group")
 return <div className={s.root} dir="rtl" data-mode={admin?"admin":"member"} id="service-center">
  <div className={s.hero}>
   <div className={s.row}><small>{admin?"مدیر":"عضو"} · {view?.profileName ? view.profileName+" · " : ""}پیش‌نمایش خصوصی</small><MemberLogout /></div>
   <div className={s.row}>
    <h1>{admin?"مدیریت خدمات":"خدمات من"}</h1>
    <button className={s.alt} disabled={busy} onClick={()=>send()}><RefreshCw size={17}/> تازه‌سازی</button>
   </div>
   <p>مبلغ، ظرفیت و پرداخت آزمایشی‌اند. هیچ وجهی دریافت نمی‌شود.</p>
  </div>
  {error&&<p role="alert" className={s.alert}>{error} <button className={s.alt} onClick={()=>send()}>دریافت دوباره</button></p>}
  {busy&&<p role="status">در حال دریافت خدمات…</p>}
  {view&&shop&&care&&<fieldset disabled={busy}>
   <nav aria-label={admin?"بخش‌های مدیریت خدمات":"بخش‌های خدمات من"}>
    {!admin&&<a href="#rights"><CalendarDays/>دسترسی‌ها</a>}
    <a href="#products"><BookOpen/>بسته‌ها</a><a href="#orders"><ReceiptText/>سفارش‌ها</a>
    <a href="#care"><MessagesSquare/>مشاوره</a>
   </nav>
   <NextStep view={view} admin={admin}/>
   {!admin&&<section id="rights" tabIndex={-1}>
    {shop.requests.filter(r=>r.status!=="manual").map(r=><p className={s.note} key={r.id}>
     درخواست {r.action==="renew"?"تمدید":"ارتقا"} برای {r.title} {r.status==="approved"?"تأیید شد":"رد شد"}. <a href={"#request-"+r.id}>مشاهدهٔ دلیل و شرایط ←</a>
    </p>)}
    <h2>دسترسی‌های فعال</h2>
    {!shop.grants.length&&!shop.prior.length&&!view.standing.length&&<p>هنوز خدمت فعالی ندارید. <a href="#products">انتخاب بسته ←</a></p>}
    <div className={s.grid}>{shop.grants.map(g=><Service key={g.id} g={g} view={view} send={send}/>)}</div>
    {shop.rights.course&&!shop.rights.review&&<p className={s.note}>این دوره شامل بررسی اختصاصی نیست.</p>}
   </section>}
   {!admin&&<section aria-label="برنامهٔ وبینارها">
    <h2>وبینارهای آیندهٔ من</h2>
    {view.webinars.filter(w=>Date.parse(w.startsAt)>Date.now()).map(w=>{
     const grant=shop.grants.find(g=>g.webinarIds.includes(w.id))
     return <p key={w.id}>{grant?<a href={destination(grant,"webinar",grant.webinarIds.indexOf(w.id))}>{w.title} · {time(w.startsAt)} ←</a>:<Link href="/webinars">{w.title} · {time(w.startsAt)} ←</Link>}</p>
    })}
    {!view.webinars.some(w=>Date.parse(w.startsAt)>Date.now())&&<p>هنوز وبینار آینده‌ای برای شما ثبت نشده است.</p>}
    {!!view.standing.length&&<details className={s.card}><summary>سوابق دسترسی حساب</summary>
     <p>سهمیهٔ بررسی فقط از تعهد مستند بسته محاسبه می‌شود.</p>
     {view.standing.map(x=><p key={x.id}>{x.kind==="consulting"?"مشاوره":x.kind==="webinar"?"وبینار":"دسترسی دستی"} · {time(x.starts_at)} تا {time(x.expires_at)} {x.revoked_at?"· لغوشده":""}</p>)}
    </details>}
   </section>}
   {shop.prior.map(p=><p className={s.note} key={p.id}>{p.note}</p>)}
   <section id="products" tabIndex={-1}>
    <h2>{admin?"مدیریت بسته‌ها":"انتخاب بسته"}</h2>
    {notice&&<p role="status" className={s.note}>{notice}</p>}
    <p>هر دو سطح دوره شامل {shop.shared.join(" و ")} هستند.</p>
    {admin?<>
     {shop.courseConflict&&<p role="alert" className={s.alert}>جلسه‌ها یا منابع سطح‌های دوره و بسته‌های پیوست‌دار یکسان نیستند. محتوای فرم‌ها را مقایسه و برای خریدهای آینده نسخهٔ مشترک را در یکی از دو سطح تأیید کنید.</p>}
     <ProductForm webinars={view.webinars} send={send}/>
     {shop.products.map(p=><ProductForm conflict={shop.courseConflict} key={[p.id,p.version,p.courseVersion].join(":")} p={p} webinars={view.webinars} send={send}/>)}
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
     {!shop.rights.course&&plus?.fullReview&&group&&!group.full&&!group.closed&&<p className={s.note}>ظرفیت بررسی تکمیل است. سطح گروهی را جداگانه بخرید یا رایگان منتظر سطح بالاتر بمانید. ارتقای خودکار وجود ندارد.</p>}
     <div className={s.grid}>{shop.products.map(p=><Offer budgetReady={care.budgetState==="ready"&&!!care.budget} key={p.id} p={p} shop={shop} send={send}/>)}</div>
    </>}
   </section>
   <section id="orders" tabIndex={-1}>
    <h2>سفارش‌ها و رسیدها</h2>
    {!shop.orders.length&&!shop.requests.length&&<p>هنوز سفارشی ثبت نشده است.</p>}
    {shop.requests.map(r=><Decision key={r.id} request={r} admin={admin} send={send}/>)}
    {shop.orders.map(o=><Receipt key={o.id} o={o} send={send} admin={admin}/>)}
   </section>
   <section id="care" tabIndex={-1}>
    <h2>{admin?"صف بررسی آرش":"پرونده مالی و مشاوره"}</h2>
    {!admin&&<ReviewForm key={[revision,care.file?.holdingsVersionId,care.review?.id].join(":")} care={care} send={send}/>}
    {admin&&!care.cases.length&&<p>درخواستی با رضایت و حق معتبر وجود ندارد.</p>}
    {care.cases.map(c=><ReviewCard key={c.id} c={c} send={send} admin={admin}/>)}
   </section>
   <div className={s.row}>
    <a href="#service-center">بالای بخش خدمات ↑</a>
    {admin
     ? process.env.NEXT_PUBLIC_PILOT_562 !== "isolated" && <Link href="/admin">پنل مدیریت ←</Link>
     : <a href="#main-content">بالای داشبورد ↑</a>}
   </div>
  </fieldset>}
 </div>
}
export default ServiceCenter
