import {randomUUID} from 'node:crypto'

// This lab runs inside server.mjs's SQLite write transaction, including all
// availability checks. It has no provider callback or production credentials.
const DAY=86400000
const shared=['جلسهٔ گروهی','منابع و تمرین‌های دوره']
const levels={group:'گروهی',plus:'گروهی با بررسی شخصی'}
function ensure(ok,message='اطلاعات بسته معتبر نیست'){if(!ok)throw Error(message)}
function number(n,min,max){ensure(Number.isSafeInteger(n)&&n>=min&&n<=max);return n}
function label(s,max){ensure(typeof s==='string'&&s.trim()&&s.length<=max);return s.trim()}
function price(n){return number(n,1,1e9)}
function defaults(){
 return {description:'',startsAt:null,endsAt:null,courseCapacity:null,reviewCapacity:null,
  responseHours:null,resources:[],webinarIds:[],renewal:false,upgrade:false,archived:false}
}
function validLink(value){
 const url=label(value,2048)
 ensure(!/[\u0000-\u0020\\]/.test(url),'نشانی منبع معتبر نیست')
 if(/^\/(?!\/)/.test(url))return url
 ensure(/^https:\/\//i.test(url)&&URL.canParse(url),'نشانی امن منبع لازم است')
 const link=new URL(url)
 ensure(!link.username&&!link.password,'اطلاعات ورود در نشانی مجاز نیست')
 return url
}
function options(p,old){
 const next=defaults()
 for(const key of Object.keys(next))next[key]=p[key]===undefined?(old?.[key]??next[key]):p[key]
 ensure(typeof next.description==='string'&&next.description.length<=1200)
 for(const key of ['renewal','upgrade','archived'])ensure(typeof next[key]==='boolean')
 for(const key of ['courseCapacity','reviewCapacity'])if(next[key]!==null)number(next[key],0,10000)
 for(const key of ['startsAt','endsAt'])if(next[key]!==null)number(next[key],0,8640000000000000)
 ensure(next.startsAt===null||next.endsAt===null||next.startsAt<next.endsAt,'پایان فروش باید پس از شروع باشد')
 if(next.responseHours!==null)number(next.responseHours,1,8760)
 ensure(Array.isArray(next.resources)&&next.resources.length<=50)
 next.resources=next.resources.map(r=>{
  ensure(typeof r?.archive==='boolean')
  return {title:label(r.title,160),url:validLink(r.url),archive:r.archive}
 })
 ensure(Array.isArray(next.webinarIds)&&next.webinarIds.length<=50)
 next.webinarIds=[...new Set(next.webinarIds.map(id=>{
  ensure(typeof id==='string'&&/^[a-zA-Z0-9._:-]{1,128}$/.test(id),'شناسهٔ وبینار معتبر نیست')
  return id
 }))]
 return next
}
const closed=(p,now)=>p.archived===true||p.startsAt!=null&&now<p.startsAt||p.endsAt!=null&&now>=p.endsAt
function publicOffer(p){
 const {resources,webinarIds,...fields}=p
 return fields
}
function product(id,title,amount,level,service,limit,days,followups,months=3,version=1){
 return {...defaults(),id,title,price:amount,level,service,limit,days,followups,months,version}
}
// Only future offers reference this definition. Never hydrate an order or a
// grant from the current course, even while migrating pre-shared lab data.
const tier=p=>p.id==='group'||p.id==='plus'
const linked=p=>p.level!=='none'
function definition(p){
 return {months:p.months,webinarIds:p.webinarIds??[],
  resources:(p.resources??[]).map(({title,url,archive})=>({title,url,archive}))}
}
function sameContent(a,b){return JSON.stringify(definition(a))===JSON.stringify(definition(b))}
function reference(p){
 if(!linked(p))return p
 return {...publicOffer(p),courseId:'main'}
}
function sharedCourse(s){
 const group=s.products.find(p=>p.id==='group')
 const plus=s.products.find(p=>p.id==='plus')
 ensure(group&&plus,'تعریف دو سطح دوره کامل نیست')
 const current=s.course
 const content=p=>current?{...current,...p}:p
 const conflict=!sameContent(content(group),content(plus))||
  !!current&&!sameContent(content(group),current)
 // An older bundle may have had a private, non-empty syllabus of its own.
 // Never silently discard it on migration. Compare content only since the
 // attachment duration belongs to the consulting package.
 const attachedConflict=s.products.some(p=>linked(p)&&!tier(p)&&
  (p.resources?.length||p.webinarIds?.length)&&
  !sameContent({...p,months:group.months},content(group)))
 if(conflict||attachedConflict)return null
 if(!current){
  s.course={id:'main',version:1,...structuredClone(definition(group))}
  s.products=s.products.map(reference)
 }
 return s.course
}
function project(p,course){
 if(!linked(p))return {...p,courseId:null,courseVersion:null}
 if(!course)return {...p,courseId:'main',courseVersion:null}
 return {...p,courseId:course.id,courseVersion:course.version,
  months:tier(p)?course.months:p.months,resources:course.resources,webinarIds:course.webinarIds}
}
export function init(db,now){
 if(db.shop){sharedCourse(db.shop);return}
 const group=product('group',levels.group,100,'group','none',0,0,0)
 const plus=product('plus',levels.plus,200,'plus','portfolio',2,45,1)
 const solo=product('solo','بررسی مستقل پرونده',120,'none','portfolio',1,30,1,0)
 const bundle=product('bundle','بررسی همراه دوره',220,'group','portfolio',1,30,1)
 db.shop={products:[group,plus,solo,bundle],capacity:{course:12,review:12},orders:[],grants:[],requests:[],
  prior:[{id:'B-02',user:'b',note:'تعهد نامشخص خرید قبلی در دست بررسی است. کد پیگیری B-02'}]}
 for(const user of ['a','j','b']){
  const personal=user==='b'
  db.shop.grants.push({resources:[],webinarIds:[],product:personal?null:'group',id:user+'-01',user,prior:true,kind:personal?'review':'course',
   source:'سند خرید قبلی '+user+'-01',starts:now-15*DAY,expires:now+30*DAY,version:1,
   level:personal?'none':'group',service:personal?'portfolio':'none',
   used:personal?1:0,limit:personal?3:0,followups:personal?2:0})
 }
 sharedCourse(db.shop)
 act(db,'j',{action:'order',product:'bundle'},now)
}
// Match sql/consultation_entitlement_gate.sql, independent of broad full access.
const live=(g,now)=>!g.revoked&&g.starts<=now&&now<g.expires
function active(db,id,now){
 const grants=db.shop.grants.filter(g=>g.user===id&&live(g,now))
 for(const g of grants){
  g.resources??=[]
  g.webinarIds??=[]
  if(g.product===undefined){
   g.product=g.prior?(g.kind==='course'?'group':null):
    db.shop.orders.find(o=>g.id===o.id+'-'+g.kind)?.product??null
  }
 }
 return grants
}
export const activeReviews=(db,id,now)=>active(db,id,now).filter(g=>g.kind==='review').sort((a,b)=>a.expires-b.expires)
export function rights(db,id,now){
 const reviews=activeReviews(db,id,now)
 return {course:active(db,id,now).find(g=>g.kind==='course')??null,
  review:reviews.find(g=>g.used<g.limit)??reviews[0]??null}
}
function wants(p,kind){return kind==='course'?p.level!=='none':p.service!=='none'}
function held(o){return ['pending','check'].includes(o.status)}
function availability(shop,id,p,now,keepCourse=false){
 function full(kind){
  const occupied=shop.grants.filter(g=>!g.prior&&g.kind===kind&&live(g,now))
  const reserved=shop.orders.filter(o=>held(o)&&wants(o.snapshot,kind)&&!(kind==='course'&&o.keepCourse))
  if(occupied.length+reserved.length>=shop.capacity[kind])return true
  const cap=p[kind+'Capacity']
  if(cap==null)return false
  return occupied.filter(g=>g.product===p.id||!g.product&&shop.orders.some(o=>o.product===p.id&&g.id===o.id+'-'+kind)).length+
   reserved.filter(o=>o.product===p.id).length>=cap
 }
 const fullCourse=!keepCourse&&wants(p,'course')&&full('course')
 const fullReview=wants(p,'review')&&(id==='ch'||full('review'))
 return {fullCourse,fullReview,full:fullCourse||fullReview}
}
export function view(db,id,now){
 const s=db.shop
 const current=rights(db,id,now)
 const visible=item=>id==='admin'||item.user===id
 const admin=id==='admin'
 const course=sharedCourse(s)
 const products=s.products.filter(p=>admin||!p.archived).map(p=>{
  const offer={...defaults(),...project(p,course)}
  return {...(admin?offer:publicOffer(offer)),closed:closed(p,now),...availability(s,id,p,now,!!current.course&&wants(p,'review'))}
 })
 const orders=s.orders.filter(visible).reverse().map(o=>{
  const snapshot={...defaults(),...o.snapshot}
  return {...o,snapshot:admin?snapshot:publicOffer(snapshot)}
 })
 return {products,courseConflict:!course,capacity:s.capacity,orders,requests:(s.requests??[]).filter(visible),
  prior:s.prior.filter(visible),grants:active(db,id,now),
  rights:current,shared}
}
function save(s,p){
 ensure(p&&typeof p==='object')
 const common=sharedCourse(s)
 const original=s.products.find(item=>item.id===p.id)
 const old=original&&project(original,common)
 ensure(!p.id||old,'بسته پیدا نشد')
 ensure(!old||p.version===undefined||old.version===p.version,'نسخهٔ جدید بسته را ببینید')
 const course=['group','plus'].includes(p.id)
 const group=p.id==='group'
 const level=course?p.id:p.level
 ensure(['group','plus','none'].includes(level))
 ensure(group||['portfolio','budget'].includes(p.service))
 const next=product(old?.id??randomUUID(),label(p.title,90),price(p.price),level,group?'none':p.service,
  group?0:number(p.limit,1,100),group?0:number(p.days,1,365),group?0:number(p.followups,0,50),
  level==='none'?0:number(p.months??old?.months,1,12),(old?.version??0)+1)
 ensure(!linked(next)||p.courseId==null||p.courseId==='main','دورهٔ انتخابی پیدا نشد')
 ensure(!linked(next)||common||course&&p.confirmConflict===true,'محتوای دو سطح متفاوت است. تعریف مشترک را تأیید کنید')
 // Do not copy attached content into a detached consultation by default.
 const fallback=old&&linked(old)&&!linked(next)?publicOffer(old):old
 Object.assign(next,options(p,fallback))
 if(course&&(!common||!sameContent(common,next))){
  s.course={id:'main',version:(s.course?.version??1)+1,...structuredClone(definition(next))}
  for(const item of s.products){
   if(item===original||!linked(item))continue
   item.version++
   if(tier(item))item.months=next.months
  }
  s.products=s.products.map(reference)
 }
 const stored=reference(next)
 if(old)s.products[s.products.findIndex(item=>item.id===old.id)]=stored
 else s.products.push(stored)
 return project(stored,s.course)
}
function terms(p){
 const parts=[]
 if(wants(p,'course'))parts.push('دورهٔ '+levels[p.level]+' برای '+p.months+' ماه')
 if(wants(p,'review'))parts.push(p.limit+' بررسی '+(p.service==='budget'?'بودجه':'پرونده')+' در '+p.days+' روز با '+p.followups+' پرسش تکمیلی برای هر بررسی')
 if(wants(p,'review')&&p.responseHours!=null)parts.push('مهلت پاسخ آزمایشی '+p.responseHours+' ساعت')
 return parts.join('، ')
}
function expires(start,months){
 const d=new Date(start)
 const day=d.getUTCDate()
 d.setUTCMonth(d.getUTCMonth()+months,1)
 const end=new Date(d)
 end.setUTCMonth(end.getUTCMonth()+1,0)
 return d.setUTCDate(Math.min(day,end.getUTCDate()))
}
function activate(s,o,now){
 const p=o.snapshot
 for(const kind of ['course','review']){
  if(!wants(p,kind)||kind==='course'&&o.keepCourse)continue
  const review=kind==='review'
  const withContent=!review||!wants(p,'course')
  s.grants.push({product:p.id,courseId:review?null:p.courseId??null,courseVersion:review?null:p.courseVersion??null,
   resources:withContent?structuredClone(p.resources??[]):[],webinarIds:withContent?[...(p.webinarIds??[])]:[],
   responseHours:review?p.responseHours??null:null,id:o.id+'-'+kind,user:o.user,source:o.title,version:o.version,kind,starts:now,
   expires:review?now+p.days*DAY:expires(now,p.months),level:p.level,service:review?p.service:'none',
   used:0,limit:review?p.limit:0,followups:review?p.followups:0})
 }
 o.status='paid'
 o.activatedAt=now
 return o
}
export function act(db,id,b,now){
 const s=db.shop
 const admin=id==='admin'
 const own=s.orders.filter(o=>o.user===id)
 const o=s.orders.find(x=>x.id===b.order&&(admin||x.user===id))
 if(b.action==='decide'){
  ensure(admin,'فقط مدیر مجاز است')
  const request=s.requests?.find(r=>r.id===b.request)
  ensure(request?.status==='manual','درخواست باز پیدا نشد')
  ensure(['approved','rejected'].includes(b.decision),'تصمیم معتبر نیست')
  const reason=label(b.reason,500),terms=label(b.terms,500)
  return Object.assign(request,{status:b.decision,reason,terms,decidedAt:now})
 }
 if(['capacity','save','resolve'].includes(b.action)){
  ensure(admin,'فقط مدیر مجاز است')
  if(b.action==='capacity')return s.capacity={course:number(b.course,0,10000),review:number(b.review,0,10000)}
  if(b.action==='save')return save(s,b.product)
  ensure(o?.status==='manual','سفارش در انتظار تصمیم نیست')
  const amount=price(b.price),memo=label(b.terms,300)
  Object.assign(o,{price:amount,terms:'بدون تمدید یا خرید دوبارهٔ دوره. '+terms({...o.snapshot,level:'none'})+'؛ '+memo,keepCourse:true,status:'ready'})
  return o
 }
 ensure(!admin,'حساب عضو لازم است')
 if(['renew','upgrade'].includes(b.action)){
  const p=s.products.find(x=>x.id===b.product)
  ensure(p&&!closed(p,now)&&p[b.action==='renew'?'renewal':'upgrade'],'درخواست برای این بسته فعال نیست')
  const grant=active(db,id,now).find(g=>g.product===p.id)
  ensure(grant,'حق فعال این بسته لازم است')
  const requests=s.requests??=[]
  const prior=requests.find(r=>r.user===id&&r.action===b.action&&r.grant===grant.id)
  if(prior)return prior
  const request={id:randomUUID(),user:id,product:p.id,grant:grant.id,title:p.title,action:b.action,createdAt:now,status:'manual'}
  requests.push(request)
  return request
 }
 if(['order','wait'].includes(b.action)){
  const course=sharedCourse(s)
  const offer=s.products.find(x=>x.id===b.product)
  ensure(offer,'بسته پیدا نشد')
  ensure(course||!linked(offer),'تعریف مشترک دوره نیاز به بررسی مدیر دارد')
  const p=project(offer,course)
  ensure(!closed(p,now),'فروش این بسته اکنون باز نیست')
  const wait=b.action==='wait'
  const found=own.find(x=>x.product===p.id&&(wait?x.status==='wait':['manual','ready','pending','check'].includes(x.status)))
  if(found)return found
  const overlap=wants(p,'course')&&!!rights(db,id,now).course
  ensure(!overlap||wants(p,'review'),'این دوره را دارید')
  const full=availability(s,id,p,now,overlap).full
  ensure(full===wait,full?'ظرفیت تکمیل است':'ظرفیت باز است')
  const order={id:randomUUID(),user:id,title:p.title,product:p.id,version:p.version,
   snapshot:structuredClone(p),createdAt:now,price:wait?0:p.price,terms:wait?'انتظار رایگان بدون تضمین نوبت':terms(p),
   status:wait?'wait':overlap?'manual':'ready'}
  s.orders.push(order)
  return order
 }
 ensure(o&&['pay','reconcile'].includes(b.action),'سفارش در دسترس نیست')
 if(o.status==='paid')return o
 if(b.action==='reconcile'){
  ensure(held(o),'سفارش نیاز به تطبیق ندارد')
  return activate(s,o,now)
 }
 if(held(o))return o
 ensure(o.status==='ready','پرداخت این سفارش مجاز نیست')
 const p=o.snapshot
 ensure(sharedCourse(s)||!linked(p)||o.keepCourse,'تعریف مشترک دوره نیاز به بررسی مدیر دارد')
 const current=s.products.find(x=>x.id===p.id)
 ensure(current&&!closed(current,now)&&!closed(p,now),'بازهٔ فروش بسته فعال نیست. پرداخت انجام نشد')
 if(wants(p,'course')&&!o.keepCourse){
  ensure(!own.some(x=>held(x)&&!x.keepCourse&&wants(x.snapshot,'course')),'ابتدا رسید دوره را پیگیری کنید')
  if(rights(db,id,now).course){
   ensure(wants(p,'review'),'این دوره را دارید')
   o.status='manual'
   return o
  }
 }
 ensure(!availability(s,id,p,now,o.keepCourse).full&&!availability(s,id,{...p,courseCapacity:current.courseCapacity,reviewCapacity:current.reviewCapacity},now,o.keepCourse).full,'ظرفیت تکمیل است. پرداختی انجام نشد')
 ensure(['normal','late','fail'].includes(b.mode??'normal'),'روش آزمون معتبر نیست')
 o.attemptedAt=now
 if(b.mode==='late'||b.mode==='fail'){
  o.status=b.mode==='late'?'pending':'check'
  return o
 }
 return activate(s,o,now)
}
