import test from 'node:test'
import assert from 'node:assert/strict'
import {init,view,act,rights,activeReviews} from './commerce.mjs'
const now=Date.UTC(2026,11,13)
function fixture(){
 const db={}
 init(db,now)
 const run=(id,action,params={})=>act(db,id,{action,...params},now)
 const order=(id,product)=>run(id,'order',{product}).id
 const buy=(id,product)=>run(id,'pay',{order:order(id,product)})
 return {db,run,order,buy,state:(id,time=now)=>view(db,id,time)}
}
test('الف و ب • documented ownership and expiry',()=>{
 const {state}=fixture()
 assert.equal(state('a').rights.course.level,'group')
 assert.equal(state('a').rights.review,null)
 const {review}=state('b').rights
 assert.equal(review.limit-review.used,2)
 assert.equal(state('b').prior[0].id,'B-02')
 assert.equal(state('b',review.expires).rights.review,null)
 assert.equal(state('admin').rights.review,null)
 assert.equal(state('p').prior.length,0)
})
test('پ و ت • same course, immutable terms and isolated receipts',()=>{
 const {run,state,buy}=fixture()
 const paid=buy('p','group')
 assert.throws(()=>run('t','pay',{order:paid.id}))
 run('p','pay',{order:paid.id})
 assert.equal(state('p').grants.length,1)
 assert.equal(state('p').rights.review,null)
 buy('t','plus')
 assert.deepEqual(state('t').shared,state('p').shared)
 const product={...state('admin').products.find(p=>p.id==='plus'),limit:5}
 assert.throws(()=>run('p','save',{product}))
 run('admin','save',{product})
 assert.equal(state('t').rights.review.limit,2)
 assert.equal(state('t').orders[0].snapshot.version,1)
 assert.equal(state('t',state('t').rights.review.expires).rights.review,null)
 assert.ok(state('t',state('t').rights.review.expires).rights.course)
})
test('ث • independent and linked service, no extra entitlement from attached plus',()=>{
 for(const product of ['solo','bundle']){
  const {db,buy,state,run}=fixture()
  const next=run('admin','save',{product:{...state('admin').products.find(p=>p.id===product),id:undefined,level:product==='solo'?'none':'plus'}})
  buy('s',next.id)
  assert.equal(!!state('s').rights.course,product==='bundle')
  assert.equal(activeReviews(db,'s',now).length,1)
 }
})
test('ج • manual overlap holds only this purchase; no extension',()=>{
 const {run,state,buy}=fixture()
 const order=state('j').orders[0].id
 const expires=state('j').rights.course.expires
 assert.throws(()=>run('j','pay',{order}))
 buy('j','solo')
 assert.ok(state('j').rights.review)
 assert.throws(()=>run('j','resolve',{order,terms:'تصمیم',price:40}))
 run('admin','resolve',{order,terms:'تصمیم',price:40})
 const quote=state('j').orders.find(o=>o.id===order)
 assert.equal(quote.price,40)
 assert.match(quote.terms,/تصمیم/)
 assert.equal(quote.status,'ready')
 run('j','pay',{order})
 assert.equal(state('j').rights.course.expires,expires)
 assert.equal(state('j').grants.filter(g=>g.kind==='course').length,1)
})
test('چ • full review, full course and free waitlist',()=>{
 const {run,state,buy}=fixture()
 assert.equal(run('ch','wait',{product:'plus'}).price,0)
 assert.equal(state('ch').grants.length,0)
 buy('ch','group')
 run('admin','capacity',{course:0,review:5})
 for(const product of ['group','plus']){
  assert.throws(()=>buy('p',product))
  assert.equal(run('p','wait',{product}).price,0)
 }
 assert.ok(state('ch').rights.course)
})
for(const mode of ['fail','late'])test(mode+' • reserve final seat through uncertain result and reconcile once',()=>{
 const {run,state,order,db}=fixture()
 run('admin','capacity',{course:1,review:1})
 const x=order('p','plus'), y=order('t','plus')
 run('p','pay',{order:x,mode})
 run('p','pay',{order:x})
 assert.equal(state('p').grants.length,0)
 assert.throws(()=>run('t','pay',{order:y}))
 for(let i=0;i<2;i++)run('p','reconcile',{order:x})
 assert.equal(activeReviews(JSON.parse(JSON.stringify(db)),'p',now).length,1)
 assert.equal(state('p').grants.length,2)
 assert.equal(state('t').grants.length,0)
})
function editProduct(f,id,patch){
 const existing=f.state('admin').products.find(p=>p.id===id)
 return f.run('admin','save',{product:{...existing,...patch}})
}
test('content stays with the original live grant only, including after archival',()=>{
 const f=fixture()
 const resources=[{title:'آرشیو',url:'/hidden',archive:true}]
 editProduct(f,'plus',{resources,description:'نمونه',webinarIds:['private-1'],responseHours:36})
 const receipt=f.order('t','plus')
 const absent=id=>assert.doesNotMatch(JSON.stringify(f.state(id)),/hidden|private-1/)
 absent('t')
 absent('a')
 f.run('t','pay',{order:receipt})
 const {course,review}=f.state('t').rights
 assert.deepEqual(course.resources,resources)
 assert.deepEqual(course.webinarIds,['private-1'])
 assert.equal(review.responseHours,36)
 assert.deepEqual(review.resources,[])
 editProduct(f,'plus',{resources:[],webinarIds:[],archived:true})
 assert.deepEqual(f.state('t').rights.course.resources,resources)
 assert.doesNotMatch(JSON.stringify(f.state('t',course.expires)),/hidden|private-1/)
 assert.equal(f.state('p').products.some(p=>p.id==='plus'),false)
 assert.throws(()=>f.buy('p','plus'))
 absent('p')
})
test('offer sale windows include start only, archive stops fresh collection but preserves settlement',()=>{
 const f=fixture()
 editProduct(f,'solo',{startsAt:now+1,endsAt:now+2})
 assert.throws(()=>f.order('s','solo'))
 const {id}=act(f.db,'s',{action:'order',product:'solo'},now+1)
 assert.throws(()=>act(f.db,'s',{action:'pay',order:id},now+2))
 const order=f.order('t','plus')
 f.run('t','pay',{order,mode:'late'})
 const ready=f.order('p','plus')
 editProduct(f,'plus',{archived:true})
 assert.throws(()=>f.run('p','pay',{order:ready}))
 f.run('t','reconcile',{order})
 assert.ok(f.state('t').rights.review)
})
test('per-offer caps cover held and activated purchases without affecting other offers',()=>{
 const f=fixture()
 editProduct(f,'plus',{reviewCapacity:1})
 const x=f.order('p','plus'), y=f.order('t','plus')
 f.run('p','pay',{order:x,mode:'fail'})
 assert.throws(()=>f.run('t','pay',{order:y}))
 f.run('p','reconcile',{order:x})
 assert.throws(()=>f.run('t','pay',{order:y}))
 f.buy('t','solo')
 editProduct(f,'group',{courseCapacity:0})
 assert.throws(()=>f.buy('s','group'))
 assert.ok(f.state('t').rights.review)
})
test('manual policy requests need owner and enabled flag, never alter rights',()=>{
 const f=fixture()
 const initial=structuredClone(f.state('a').rights)
 assert.throws(()=>f.run('a','renew',{product:'group'}))
 editProduct(f,'group',{renewal:true,upgrade:true})
 for(const action of ['renew','upgrade']){
  assert.throws(()=>f.run('t',action,{product:'group'}))
  f.run('a',action,{product:'group'})
  f.run('a',action,{product:'group'})
 }
 assert.equal(f.state('admin').requests.length,2)
 assert.equal(f.state('t').requests.length,0)
 assert.deepEqual(f.state('a').rights,initial)
})
test('reject invalid links, timing and capacity values',()=>{
 const f=fixture()
 assert.throws(()=>editProduct(f,'group',{resources:[{title:'منبع',archive:false,url:'invalid'}]}))
 for(const fields of [{startsAt:now,endsAt:now},{responseHours:0},{reviewCapacity:-1},{upgrade:'false'}]){
  assert.throws(()=>editProduct(f,'plus',fields))
 }
})
test('shared course duration changes both offers while preserving purchased term',()=>{
 const f=fixture()
 f.buy('p','group')
 const original=f.state('p').rights.course.expires
 const plus=f.state('admin').products.find(p=>p.id==='plus')
 f.run('admin','save',{product:{...plus,months:6}})
 assert.deepEqual(f.state('admin').products.slice(0,2).map(p=>[p.months,p.version]),[[6,2],[6,2]])
 assert.equal(f.state('p').rights.course.expires,original)
 assert.equal(f.state('p').orders[0].snapshot.months,3)
})
test('edits from either tier version future course content, not existing receipts or grants',()=>{
 const f=fixture()
 const v2={webinarIds:['first'],resources:[{title:'بایگانی',url:'/v2',archive:true}]}
 editProduct(f,'plus',{...v2,price:500,reviewCapacity:4})
 f.buy('p','group')
 const order=f.order('t','plus')
 const stale=f.state('admin').products.find(p=>p.id==='plus')
 const v3={webinarIds:['second'],resources:[{title:'تمرین',url:'/v3',archive:false}]}
 editProduct(f,'group',{...v3,price:250,courseCapacity:3})
 assert.throws(()=>f.run('admin','save',{product:stale}))
 f.run('t','pay',{order})
 for(const id of ['p','t']){
  const {rights,orders}=f.state(id)
  assert.equal(orders[0].snapshot.courseVersion,2)
  assert.equal(rights.course.courseVersion,2)
  assert.deepEqual(rights.course.webinarIds,v2.webinarIds)
  assert.deepEqual(rights.course.resources,v2.resources)
  assert.equal(f.state(id,rights.course.expires).rights.course,null)
 }
 for(const level of ['plus','group']){
  const paid=f.buy('new-'+level,level)
  const {course,review}=f.state('new-'+level).rights
  assert.equal(paid.price,level==='plus'?500:250)
  assert.equal(course.courseVersion,3)
  assert.deepEqual(course.resources,v3.resources)
  assert.deepEqual(course.webinarIds,v3.webinarIds)
  assert.equal(!!review,level==='plus')
 }
 const [group,plus]=f.state('admin').products
 assert.deepEqual([group.reviewCapacity,plus.courseCapacity,group.courseCapacity,plus.reviewCapacity],[null,null,3,4])
})
test('legacy mismatch is visible and blocks new enrollment until an explicit choice',()=>{
 const f=fixture()
 f.buy('p','group')
 const original=structuredClone(f.state('p').rights.course)
 delete f.db.shop.course
 f.db.shop.products[0].webinarIds=['old-a']
 f.db.shop.products[1].webinarIds=['old-b']
 const admin=f.state('admin')
 assert.equal(admin.courseConflict,true)
 assert.deepEqual(admin.products.slice(0,2).map(p=>p.webinarIds),[['old-a'],['old-b']])
 assert.throws(()=>f.order('s','bundle'))
 assert.throws(()=>f.order('t','plus'))
 assert.throws(()=>editProduct(f,'group',{}))
 f.buy('s','solo')
 editProduct(f,'plus',{confirmConflict:true})
 assert.equal(f.state('admin').courseConflict,false)
 f.buy('t','group')
 assert.deepEqual(f.state('t').rights.course.webinarIds,['old-b'])
 assert.deepEqual(f.state('p').rights.course,original)
})
test('attached course inherits common content but uses the explicit package duration and review',()=>{
 const f=fixture()
 editProduct(f,'group',{months:6,webinarIds:['live']})
 assert.throws(()=>editProduct(f,'bundle',{courseId:'other'}))
 editProduct(f,'bundle',{courseId:'main',level:'plus',months:1,limit:4,webinarIds:['override']})
 const order=f.buy('s','bundle')
 assert.equal(order.snapshot.months,1)
 assert.equal(order.snapshot.courseId,'main')
 assert.deepEqual(f.state('s').rights.course.webinarIds,['live'])
 assert.equal(activeReviews(f.db,'s',now).length,1)
 assert.equal(f.state('s').rights.review.limit,4)
 editProduct(f,'bundle',{level:'none',resources:[],webinarIds:[]})
 f.buy('t','bundle')
 assert.equal(f.state('t').rights.course,null)
 assert.deepEqual(f.state('t').rights.review.webinarIds,[])
})
test('manual outcome is private, requires both fields and cannot mutate a right or be rewritten',()=>{
 const f=fixture()
 editProduct(f,'group',{renewal:true,upgrade:true})
 const initial=structuredClone(f.state('a').rights)
 for(const action of ['renew','upgrade']){
  const {id}=f.run('a',action,{product:'group'})
  const result={request:id,decision:action==='renew'?'approved':'rejected',reason:'دلیل',terms:'شرایط'}
  assert.throws(()=>f.run('a','decide',result))
  assert.throws(()=>f.run('admin','decide',{...result,reason:''}))
  assert.throws(()=>f.run('admin','decide',{...result,terms:''}))
  f.run('admin','decide',result)
  assert.throws(()=>f.run('admin','decide',result))
  const notice=f.state('a').requests.find(r=>r.id===id)
  assert.deepEqual([notice.status,notice.reason,notice.terms,notice.decidedAt],[result.decision,result.reason,result.terms,now])
  assert.equal(f.state('j').requests.length,0)
  assert.deepEqual(f.state('a').rights,initial)
 }
})
test('a legacy bundle with independent content requires explicit reconciliation',()=>{
 const f=fixture()
 delete f.db.shop.course
 f.db.shop.products.find(p=>p.id==='bundle').webinarIds=['separate']
 assert.equal(f.state('admin').courseConflict,true)
 assert.throws(()=>f.order('s','bundle'))
 editProduct(f,'group',{confirmConflict:true,webinarIds:['common']})
 assert.equal(f.state('admin').courseConflict,false)
 f.buy('s','bundle')
 assert.deepEqual(f.state('s').rights.course.webinarIds,['common'])
})
