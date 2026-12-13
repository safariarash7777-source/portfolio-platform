import {renderCare} from './care-ui.mjs'
const app=document.querySelector('#app'), status=document.querySelector('#status')
const names={a:'الف · دورهٔ قبلی',b:'ب · تعهد بررسی قبلی',p:'پ · خرید گروهی',t:'ت · خرید سطح بالاتر',s:'ث · مشاورهٔ مستقل',j:'ج · هم‌پوشانی خرید',ch:'چ · ظرفیت تکمیل',admin:'مدیر · آرش صفری'}
const levels={none:'بدون دوره',group:'گروهی',plus:'گروهی با بررسی شخصی'}
const services={portfolio:'پرونده مالی',budget:'بودجه'}
const labels={manual:'بررسی دستی',ready:'آماده پرداخت',pending:'در انتظار پاسخ',paid:'فعال شد',check:'نیاز به فعال‌سازی',wait:'فهرست انتظار'}
const e=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const n=v=>Number(v).toLocaleString('fa-IR')
const date=v=>new Date(v).toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran'})
const money=v=>n(v)+' تومان آزمایشی'
const options=(items,key)=>Object.entries(items).map(([v,title])=>`<option value="${v}" ${key===v?'selected':''}>${title}</option>`).join('')
const login=()=>`<div class="login">
<div class="hero"><b>دوره و مشاوره</b><h1>ورود به فضای اعضا</h1><p>حساب آزمایشی را انتخاب و رمز همان حساب را وارد کنید.</p></div>
<form data-shop="login" class="card">
<label>حساب آزمایشی<select name="id" autocomplete="username">${options(names)}</select></label>
<label>رمز ورود<input dir="ltr" type="password" name="password" autocomplete="current-password" required></label>
<button>ورود به حساب</button></form></div>`
function grant(g){
 const course=g.kind==='course'
 return `<article class="card">
 <h3>${course?'دورهٔ '+levels[g.level]:'بررسی '+services[g.service]}</h3>
 <p>${course?'':n(g.limit-g.used)+' از '+n(g.limit)+' بررسی مانده · '}تا ${date(g.expires)}</p>
 <p class="muted">از ${e(g.source)} · نسخهٔ ${n(g.version)}</p>
 ${course?`<div class="row"><a class="button" href="/session">ورود به جلسه</a><a class="button secondary" href="/resources">منابع دوره</a></div>`:`<p>${n(g.followups)} پرسش تکمیلی برای هر بررسی</p><a href="#care">مشاهدهٔ پرونده و درخواست ←</a>`}
 </article>`
}
function offer(p,shop){
 const existing=shop.orders.find(o=>o.product===p.id&&o.version===p.version&&o.status!=='paid'&&(o.status!=='wait'||p.full))
 return `<article class="card">
 <h3>${e(p.title)}</h3>
 <p class="price">${money(p.price)}</p>
 <p>${p.level==='none'?'بدون دوره':`${n(p.months)} ماه دورهٔ ${levels[p.level]}`}</p>
 <p>${p.service==='none'?'بدون بررسی اختصاصی':`${n(p.limit)} بررسی ${services[p.service]} در ${n(p.days)} روز · ${n(p.followups)} پرسش تکمیلی برای هر بررسی`}</p>
 ${p.full?`<p class="note">ظرفیت ${p.fullCourse?'دوره':'بررسی'} تکمیل است. انتظار رایگان است و نوبت را تضمین نمی‌کند.</p>`:''}
 ${existing?'<a href="#orders">پیگیری سفارش ←</a>':shop.rights.course&&p.id==='group'?'<a href="#rights">این دوره را دارید</a>':`<button data-action="${p.full?'wait':'order'}" data-product="${e(p.id)}">${p.full?'انتظار رایگان':'بررسی پیش از پرداخت'}</button>`}
 </article>`
}
const number=(key,label,value,max,min=1)=>`<label>${label}<input type="number" inputmode="numeric" name="${key}" value="${e(value)}" required min="${min}" max="${max}"></label>`
function edit(p={}){
 const fixed=['group','plus'].includes(p.id)
 return `<details><summary>${p.id?e(p.title)+' · نسخهٔ '+n(p.version):'＋ تعریف بستهٔ مشاوره'}</summary>
 <form data-shop="save" data-product="${e(p.id)}" data-version="${e(p.version)}"><div class="grid">
 <label>عنوان<input required maxlength="90" name="title" value="${e(p.title)}"></label>
 ${number('price','مبلغ آزمایشی به تومان',p.price,1e9)}
 ${fixed?'':`<label>دورهٔ پیوست<select name="level">${options(levels,p.level)}</select></label>
 <label ${!p.months?'hidden':''}>مدت دوره به ماه<input type="number" name="months" min="1" max="12" value="${p.months||''}" required ${!p.months?'disabled':''}></label>`}
 ${p.id==='group'?'':`<label>نوع بررسی<select name="service">${options(services,p.service)}</select></label>
 ${number('limit','تعداد بررسی',p.limit,100)}${number('days','مهلت به روز',p.days,365)}${number('followups','پرسش تکمیلی برای هر بررسی',p.followups,50,0)}`}
 </div><p class="muted">${fixed?'مدت دوره سه ماه است.':'پیوست دوره، بررسی دیگری ایجاد نمی‌کند.'} تغییرات فقط برای سفارش‌های جدید است.</p><button>ذخیرهٔ بسته</button></form></details>`
}
function receipt(o,admin){
 const button=(action,title,mode='',secondary=false)=>`<button class="${secondary?'secondary':''}" data-action="${action}" data-order="${e(o.id)}" data-mode="${mode}">${title}</button>`
 return `<article class="card"><div class="row between"><h3>${e(o.title)}</h3><span class="badge">${labels[o.status]}</span></div>
 <p class="muted">${admin?names[o.user]+' · ':''}نسخهٔ ${n(o.version)} · کد پیگیری <bdi>${e(o.id)}</bdi></p>
 <p>${e(o.terms)}</p>
 ${o.status==='manual'?`<p class="note">دورهٔ شما فعال می‌ماند. مبلغ و تعهد این سفارش باید جداگانه بررسی شوند.</p>
 ${admin?`<form data-shop="resolve" data-order="${e(o.id)}">${number('price','مبلغ نهایی آزمایشی به تومان','',1e9)}<label>تعهد نهایی با حفظ دورهٔ قبلی<textarea name="terms" required maxlength="300"></textarea></label><button>ثبت برای بازبینی عضو</button></form>`:''}`:o.status==='wait'?'<p>بدون پرداخت و کسر سهمیه</p>':`<p class="price">${money(o.price)}</p>`}
 ${o.status==='ready'&&!admin?`${button('pay','تأیید شرایط و پرداخت آزمایشی','normal')}<details><summary>آزمون اختلال پرداخت</summary><div class="row">${button('pay','پاسخ دیررس','late',true)}${button('pay','خطای فعال‌سازی','fail',true)}</div></details>`:''}
 ${['pending','check'].includes(o.status)?`<p>دوباره پرداخت نکنید.</p>${admin?'':button('reconcile','پیگیری و تطبیق رسید')}`:''}</article>`
}

function render({id,shop,care}){
 if(!id)return login()
 const admin=id==='admin',c=shop.capacity
 const rights=admin?'':`<section id="rights"><h2>خدمات من</h2>
 ${shop.grants.length?`<div class="grid">${shop.grants.map(grant).join('')}</div>`:'<p class="card">هنوز خدمت فعالی ندارید. <a href="#products">انتخاب بسته ←</a></p>'}
 ${shop.rights.course&&!shop.rights.review?'<p class="note">این دوره شامل بررسی شخصی نیست.</p>':''}</section>`
 const products=admin?`${edit()}${shop.products.map(edit).join('')}
 <details><summary>ظرفیت آزمایشی</summary><form data-shop="capacity"><div class="grid">${number('course','دوره',c.course,10000,0)}${number('review','بررسی',c.review,10000,0)}</div><button>ثبت ظرفیت</button></form></details>`:
 `${shop.products[1]?.fullReview&&!shop.products[0]?.full?'<p class="note">ظرفیت بررسی تکمیل است. سطح گروهی را جداگانه بخرید یا رایگان منتظر سطح بالاتر بمانید. ارتقای خودکار وجود ندارد.</p>':''}
 <div class="grid">${shop.products.map(p=>offer(p,shop)).join('')}</div>`
 return `<div class="hero"><b>${names[id]}</b><div class="row between"><h1>${admin?'مدیریت خدمات':'دوره و مشاوره'}</h1><div class="row"><button class="secondary" data-action="refresh">تازه‌سازی</button><button class="secondary" data-action="logout">خروج</button></div></div></div>
 <nav>${admin?'':'<a href="#rights">خدمات من</a>'}<a href="#products">بسته‌ها</a><a href="#orders">سفارش‌ها</a><a href="#care">${admin?'مشاوره':'پرونده و مشاوره'}</a></nav>
 ${rights}${shop.prior.map(p=>`<p class="note">${e(p.note)}</p>`).join('')}
 <section id="products"><h2>${admin?'مدیریت بسته‌ها':'انتخاب بسته'}</h2><p>هر دو سطح دوره شامل ${shop.shared.map(e).join(' و ')} هستند.</p>${products}</section>
 <section id="orders"><h2>سفارش‌ها و رسیدها</h2>${shop.orders.map(o=>receipt(o,admin)).join('')||'هنوز سفارشی ثبت نشده است.'}</section>
 <section id="care">${renderCare(care,id,shop)}</section>`
}
let busy=false,timer
function notify(text,ok=false){
 clearTimeout(timer)
 status.hidden=!text
 status.textContent=text
 status.className=ok?'ok':''
 if(ok)timer=setTimeout(()=>status.hidden=true,3500)
}
window.send=async body=>{
 if(busy)return
 busy=true
 notify('در حال دریافت…')
 try{
  const action=body?.action
  const response=await fetch('/api',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  const result=await response.json()
  if(result.error){
   if(response.status===401&&action!=='login')app.innerHTML=login()
   notify(result.error)
   return
  }
  app.innerHTML=render(result)
  notify(body&&result.id?'اطلاعات به‌روز شد.':'',true)
  const target=action?.startsWith('care')?'care':['order','wait','resolve'].includes(action)?'orders':['pay','reconcile'].includes(action)?(result.shop.orders.find(o=>o.id===body.order)?.status==='paid'?'rights':'orders'):['save','capacity'].includes(action)?'products':null
  if(target)document.getElementById(target)?.scrollIntoView()
  else if(action)window.scrollTo(0,0)
  return result
 }catch(err){
  console.error(err)
  notify('دریافت خدمات ناموفق بود. پیش از تلاش دوباره، صفحه را تازه کنید.')
  if(!app.querySelector('form'))app.innerHTML='<button data-action="refresh">دریافت دوبارهٔ خدمات</button>'
 }finally{busy=false}
}
app.addEventListener('change',({target})=>{
 if(target.name==='level'){
  const months=target.form.elements.months
  months.disabled=months.parentElement.hidden=target.value==='none'
 }
})
app.addEventListener('click',event=>{
 const button=event.target.closest('button[data-action]')
 if(!button)return
 window.send(button.dataset.action==='refresh'?undefined:{...button.dataset})
})
app.addEventListener('submit',event=>{
 const form=event.target,action=form.dataset.shop
 if(!action)return
 event.preventDefault()
 const values=Object.fromEntries(new FormData(form))
 for(const field of form.querySelectorAll('input[type=number]:enabled'))values[field.name]=field.valueAsNumber
 if(action==='save'){
  if(form.dataset.product)Object.assign(values,{id:form.dataset.product,version:Number(form.dataset.version)})
  window.send({action,product:values})
 }else window.send({action,order:form.dataset.order,...values})
})
window.send()
