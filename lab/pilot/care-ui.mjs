const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const num=n=>n.toLocaleString('fa-IR')
const date=n=>new Date(n).toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran'})
const labels={a:'الف',b:'ب',p:'پ',t:'ت',s:'ث',j:'ج',ch:'چ'}
const states={pending:'در صف بررسی',reviewing:'در حال بررسی',draft:'پیش‌نویس آماده',approved:'تأیید آرش',published:'پاسخ منتشر شد',revoked:'رضایت لغو شد',expired:'حق منقضی شد'}
const service=c=>c.service==='budget'?'بررسی بودجه':'بررسی سبد'
function form(action,label,data,fields='',cls='') {
  return '<form data-care="'+action+'" data-body="'+escape(JSON.stringify(data))+'">'+fields+
    '<button class="'+cls+'" type="submit">'+label+'</button></form>'
}
function caseCard(c,admin) {
  const ref={caseId:c.id}
  const text=label=>'<label>'+label+'<input name="text" required maxlength="500"></label>'
  let html='<article class="card"><strong>'+service(c)+' · '+labels[c.owner]+' · نسخه '+num(c.version)+'</strong><p>'+states[c.state]+'</p>'
  if(!c.file) return html+'</article>'
  html+='<p class="muted">موجودی اعلامی در '+date(c.file.asOf)+' · '+num(c.file.amount)+' تومان</p>'
  if(c.answer) html+='<p class="note">'+escape(c.answer)+'</p>'
  if(admin){
    if(c.state==='pending') html+=form('start','شروع زمان‌سنج بررسی',ref)
    if(c.state==='reviewing') html+=form('draft','ذخیره پیش‌نویس',ref,text('پاسخ آزمایشی'))
    if(c.state==='draft') html+=form('approve','تأیید آرش',ref)
    if(c.state==='approved') html+=form('publish','ارسال پاسخ به عضو',ref)
  }
  if(c.state==='published') {
    if(admin) html+='<p>از شروع تا انتشار · '+num(c.durationMs/1000)+' ثانیه</p>'
    html+='<p>پرسش تکمیلی · '+num(c.questions.length)+' از '+num(c.followups)+'</p>'
    c.questions.forEach((q,index)=>{
      html+='<p>'+escape(q.text)+'</p>'
      if(q.reply) html+='<p class="note">'+escape(q.reply)+'</p>'
      else if(admin) html+=form('reply','ارسال پاسخ آرش',{...ref,index},text('پاسخ تکمیلی'))
      else html+='<p class="muted">منتظر پاسخ آرش</p>'
    })
    if(!admin && c.questions.length<c.followups && c.questions.every(q=>q.reply))
      html+=form('follow','ارسال پرسش',ref,text('پرسش تکمیلی'))
  }
  if(!admin) html+=form('revoke','لغو رضایت و قطع دسترسی مشاور',ref,'','secondary')
  return html+'</article>'
}

export function renderCare(care,id) {
  const admin=id==='admin'
  let html='<h2>'+(admin?'صف بررسی آرش':'پرونده مالی من')+'</h2>'
  if(!admin) {
    const {file,review}=care
    const basis={owner:id,version:file.version}
    html+='<article class="card"><strong>نسخه '+num(file.version)+' · '+date(file.asOf)+'</strong><p class="muted">فقط مبلغ ساختگی وارد کنید.</p>'+
      form('save','ثبت نسخه جدید',basis,'<label>موجودی نقدی اعلامی (تومان)<input name="amount" inputmode="numeric" required value="'+file.amount+'"></label>','secondary')+'</article>'
    if(review && review.limit>review.used) {
      html+='<article class="card"><strong>'+service(review)+'</strong><p>تا '+date(review.expires)+' · '+num(review.limit-review.used)+' بررسی باقی مانده</p>'+
        form('request','ارسال درخواست و مصرف یک سهمیه',{...basis,reviewId:review.id,token:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')},
          '<label><input type="checkbox" required name="consent"> موافقم آرش برای این بررسی فقط نسخه '+num(file.version)+' با موجودی '+num(file.amount)+' تومان را ببیند.</label>')+'</article>'
    } else html+='<p class="note">سهمیه فعالی برای درخواست جدید ندارید. دفتر مالی همچنان قابل ویرایش است.</p>'
  } else if(!care.cases.length) html+='<p class="muted">درخواست دارای رضایت و حق معتبر وجود ندارد.</p>'
  return html+care.cases.map(c=>caseCard(c,admin)).join('')
}

document.addEventListener('submit',async e=>{
  const f=e.target.closest('form[data-care]')
  if(!f) return
  e.preventDefault()
  const data=Object.fromEntries(new FormData(f))
  if(data.consent) data.consent=true
  const button=f.querySelector('button')
  if(button.disabled) return
  button.disabled=true
  try { await window.send({action:'care.'+f.dataset.care,...JSON.parse(f.dataset.body),...data}) }
  finally {button.disabled=false}
})
