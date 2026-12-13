import test from 'node:test'
import assert from 'node:assert/strict'
import * as commerce from './commerce.mjs'
import {init,view,act as perform,bindPortfolio} from './care.mjs'
import {registerHooks} from 'node:module'

// Node 24 adapter for the extensionless import used by the Next ledger.
const input = new URL('../../lib/portfolio/financialInput.ts', import.meta.url)
const hook = registerHooks({resolve(spec,ctx,next) {
  return next(ctx.parentURL===input.href && spec==='../format' ? '../format.ts' : spec,ctx)
}})
const {moneyInput} = await import(input.href).finally(()=>hook.deregister())

const act=(db,id,b,now)=>perform(db,id,b,now,moneyInput)

const now=Date.now()
function seed(){
  const db={}
  commerce.init(db,now)
  init(db,now)
  const request={action:'care.request',token:'request-key',reviewId:view(db,'b',now).review.id,consent:true,version:1}
  return {db,request}
}
test('request binds owner, consent, version and purchased review; retried token consumes once',()=>{
  const {db,request}=seed()
  assert.throws(()=>act(db,'a',request,now))
  for(const invalid of [{consent:false},{version:2},{reviewId:'unknown'}])
    assert.throws(()=>act(db,'b',{...request,...invalid},now))
  act(db,'b',request,now)
  act(db,'b',{...request,token:'second-key'},now)
  act(db,'b',request,now)
  assert.throws(()=>act(db,'b',{...request,token:'third-key'},now))
  assert.equal(view(db,'b',now).review.used,3)
  assert.equal(view(db,'admin',now).cases.length,2)
  assert.equal(view(db,'a',now).cases.length,0)
})
test('ledger version frozen, protected direct access including after revoke or expiry',()=>{
  const {db,request}=seed()
  act(db,'b',request,now)
  const caseId=view(db,'b',now).cases[0].id
  const read={action:'care.read',caseId}
  assert.throws(()=>act(db,'a',read,now))
  act(db,'admin',read,now)
  const later=view(db,'b',now).review.expires
  assert.throws(()=>act(db,'admin',read,later))
  assert.equal(view(db,'admin',later).cases.length,0)
  const edit={action:'care.save',version:1,amount:'۰'}
  act(db,'b',edit,now)
  assert.throws(()=>act(db,'b',edit,now))
  assert.equal(view(db,'b',now).file.amount,0)
  assert.equal(view(db,'admin',now).cases[0].file.amount,12000000)
  act(db,'b',{action:'care.revoke',caseId},now)
  assert.throws(()=>act(db,'admin',read,now))
  assert.throws(()=>act(db,'admin',{action:'care.start',caseId},now))
  assert.deepEqual(view(db,'admin',now),{cases:[]})
  act(db,'b',{...edit,version:2,amount:'۱۲٬۰۰۰'},later)
  assert.equal(view(db,'b',later).file.amount,12000)
})
test('draft invisible until approval and publication; separate elapsed review and followup count',()=>{
  const {db,request}=seed()
  act(db,'b',request,now)
  const caseId=view(db,'b',now).cases[0].id
  const send=(action,id='admin',index=0)=>act(db,id,{action:'care.'+action,caseId,text:'نمونه',index},action==='start'?now:now+8000)
  send('start')
  send('draft')
  assert.throws(()=>send('publish'))
  assert.throws(()=>send('approve','b'))
  send('approve')
  assert.equal(view(db,'b',now).cases[0].answer,undefined)
  send('publish')
  assert.equal(view(db,'b',now).cases[0].answer,'نمونه')
  for(let i=0;i<2;i++){
    send('follow','b')
    send('reply','admin',i)
  }
  assert.throws(()=>send('follow','b'))
  const row=view(db,'admin',now).cases[0]
  assert.equal(row.durationMs,8000)
  assert.equal(row.questions.length,2)
})
test('UUID ledger cannot use lab edits, cross owners, or share missing/unconfirmed versions',()=>{
  const {db,request}=seed()
  const owner=randomUUID(),other=randomUUID(),holdingsVersionId=randomUUID()
  db.shop.grants.find(g=>g.user==='b').user=owner
  const body={...request,holdingsVersionId}
  assert.throws(()=>act(db,owner,body,now))
  const file={version:1,holdingsVersionId,asOf:now,positions:[{title:'عنوان نمونه',quantity:null,unit:'عدد',asOf:'2026-12-01'}]}
  bindPortfolio(db,owner,{file,fileState:'ready'})
  assert.equal(view(db,other,now).file,null)
  assert.equal(JSON.stringify(db).includes(holdingsVersionId),false)
  assert.throws(()=>act(db,owner,{action:'care.save',version:1,amount:300},now))
  assert.throws(()=>act(db,owner,{...body,holdingsVersionId:randomUUID()},now))
  assert.equal(view(db,owner,now).review.used,1)
  act(db,owner,body,now)
  file.positions[0].title='ویرایش'
  bindPortfolio(db,owner,{file:null,fileState:'error'})
  act(db,owner,body,now)
  const [submitted]=view(db,'admin',now).cases
  assert.equal(submitted.file.positions[0].title,'عنوان نمونه')
  assert.equal(view(db,owner,now).review.used,2)
  assert.throws(()=>act(db,other,{action:'care.read',caseId:submitted.id},now))
  act(db,owner,{action:'care.revoke',caseId:submitted.id},now)
  assert.equal(view(db,'admin',now).cases.length,0)
})
import {randomUUID} from 'node:crypto'
