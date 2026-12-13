import {randomUUID} from 'node:crypto'
import {rights,activeReviews} from './commerce.mjs'

// Unconsented holdings live only on this request's state object, never in the JSON store.
const current = Symbol.for('arash.service-center.member-snapshot')
const uuid = id=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
export function bindPortfolio(db,id,snapshot) {
  check(uuid(id))
  Object.defineProperty(db,current,{value:{id,...snapshot},configurable:true})
}
function portfolio(db,id) {
  if(!uuid(id)) return {file:db.care.files[id],fileState:'ready'}
  const basis=db[current]
  if(!basis || basis.id!==id) return {file:null,fileState:'error'}
  return {file:basis.file,fileState:basis.fileState}
}

const ids = ['a','b','p','t','s','j','ch']
export function init(db,now) {
  db.care ??= {
    files:Object.fromEntries(ids.map(id=>[id,{amount:12000000,version:1,asOf:now}])),
    cases:[]
  }
}

function check(ok,message='دسترسی به این پرونده مجاز نیست.') {
  if(!ok) throw Error(message)
}

function active(db,c,now) {
  return !c.revoked && c.expires>now && activeReviews(db,c.owner,now).some(r=>r.id===c.reviewId)
}

export function view(db,id,now) {
  const admin=id==='admin'
  check(admin || ids.includes(id) || uuid(id))
  const cases=[]
  for(const c of db.care.cases) {
    if(!admin && c.owner!==id) continue
    const base={id:c.id,owner:c.owner,version:c.file.version,service:c.service}
    if(!active(db,c,now)) {
      if(!admin) cases.push({...base,state:c.revoked?'revoked':'expired'})
      continue
    }
    const row={...base,file:c.file,state:c.state,questions:c.questions,followups:c.followups,
      durationMs:c.durationMs,expires:c.expires}
    if(admin || c.state==='published') row.answer=c.answer
    cases.push(row)
  }
  if(admin) return {cases}
  return {...portfolio(db,id),review:rights(db,id,now).review,cases}
}

function message(text) {
  check(typeof text==='string' && text.trim() && text.length<=500,'متن بین ۱ تا ۵۰۰ نویسه لازم است.')
  return text.trim()
}

export function act(db,id,b,now,moneyInput) {
  const {cases,files}=db.care
  const admin=id==='admin'
  check(admin || ids.includes(id) || uuid(id))
  if(b.owner!==undefined) check(b.owner===id)
  const {file}=portfolio(db,id)
  if(b.action==='care.save') {
    check(ids.includes(id) && typeof moneyInput==='function' && b.version===file.version,'نسخه تغییر کرده است. پرونده را دوباره بخوانید.')
    files[id]={version:file.version+1,amount:moneyInput(b.amount,'IRT'),asOf:now}
    return
  }
  if(b.action==='care.request') {
    check(!admin && b.consent===true,'رضایت صریح برای مشاهده این نسخه لازم است.')
    check(typeof b.token==='string' && /^[a-zA-Z0-9_-]{8,100}$/.test(b.token),'شناسه درخواست معتبر نیست.')
    const prior=cases.find(c=>c.owner===id && c.token===b.token)
    if(prior) {
      check(prior.file.version===b.version && prior.file.holdingsVersionId===b.holdingsVersionId && prior.reviewId===b.reviewId,'شناسه قبلاً برای درخواست دیگری ثبت شده است.')
      return
    }
    const review=rights(db,id,now).review
    check(review && review.id===b.reviewId && review.expires>now && review.used<review.limit,'حق بررسی معتبر با سهمیه باقی‌مانده لازم است.')
    check(file && file.version===b.version && file.holdingsVersionId===b.holdingsVersionId,'نسخه تغییر کرده است. دوباره پرونده را بررسی کنید.')
    cases.unshift({id:randomUUID(),token:b.token,owner:id,file:structuredClone(file),reviewId:review.id,
      service:review.service,expires:review.expires,followups:review.followups,questions:[],
      consentAt:now,state:'pending',durationMs:null})
    review.used++
    return
  }
  const c=cases.find(c=>c.id===b.caseId)
  check(c && (admin || c.owner===id))
  if(!admin && b.action==='care.revoke') {
    c.revoked ??= now
    return
  }
  check(active(db,c,now))
  if(b.action==='care.read') return
  if(!admin && b.action==='care.follow') {
    check(c.state==='published' && c.questions.length<c.followups,'امکان پرسش تکمیلی در این مرحله وجود ندارد.')
    check(c.questions.every(q=>q.reply),'ابتدا منتظر پاسخ پرسش قبلی بمانید.')
    c.questions.push({text:message(b.text),at:now})
    return
  }
  check(admin)
  if(b.action==='care.start' && c.state==='pending') {
    c.startedAt=now
    c.state='reviewing'
  } else if(b.action==='care.draft' && c.state==='reviewing') {
    c.answer=message(b.text)
    c.state='draft'
  } else if(b.action==='care.approve' && c.state==='draft') {
    c.approvedAt=now
    c.state='approved'
  } else if(b.action==='care.publish' && c.state==='approved') {
    c.durationMs=now-c.startedAt
    c.state='published'
  } else if(b.action==='care.reply' && c.state==='published') {
    const q=c.questions.at(-1)
    check(q && !q.reply && b.index===c.questions.length-1)
    q.reply=message(b.text)
  } else throw Error('این عملیات در وضعیت فعلی مجاز نیست.')
}
