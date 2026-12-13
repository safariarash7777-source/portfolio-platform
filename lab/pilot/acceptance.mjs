import {createRequire} from 'node:module'
import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {spawn,execFileSync} from 'node:child_process'
import {createHash,X509Certificate} from 'node:crypto'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||process.env.USERPROFILE+'/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core')
const dir=mkdtempSync(tmpdir()+'/pilot-'),origin='https://127.0.0.1:32568'
const exe='C:/Program Files/Git/usr/bin/openssl.exe'
execFileSync(exe,['req','-new','-x509','-days','1','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout',dir+'/key.pem','-out',dir+'/cert.pem','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'])
const pin=createHash('sha256').update(new X509Certificate(readFileSync(dir+'/cert.pem')).publicKey.export({format:'der',type:'spki'})).digest('base64')
const server=spawn(process.execPath,['server.mjs'],{cwd:import.meta.dirname,env:{...process.env,PILOT_DATA:dir,PILOT_IP:'127.0.0.1',PORT:'32568'},stdio:['ignore','pipe','inherit']})
let browser
try{
 await new Promise((ok,no)=>{server.once('exit',no);server.stdout.once('data',ok)})
 const passwords=JSON.parse(readFileSync(dir+'/access.json'))
 const launch=()=>chromium.launch({channel:'chrome',args:['--ignore-certificate-errors-spki-list='+pin,'--no-proxy-server']})
 browser=await launch()
 const report=[],errors=[]
 async function login(id,instance=browser){
  const page=await instance.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(4500)
  await page.goto(origin)
  await page.selectOption('[name=id]',id)
  await page.fill('[name=password]',passwords[id])
  await page.click('[data-shop=login] button')
  await page.waitForSelector('#products')
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  return page
 }
 const api=(page,body,path='/api')=>page.evaluate(async({body,path})=>{
  const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  return path==='/api'?{...await r.json(),status:r.status}:r.status
 },{body,path})
 async function click(page,selector){
  const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api'&&r.request().method()==='POST'),page.click(selector)])
  const data=await r.json()
  assert.equal(r.status(),200,data.error)
  return data
 }
 async function buy(page,id){
  await click(page,'[data-action=order][data-product='+id+']')
  return click(page,'[data-action=pay][data-mode=normal]')
 }
 const admin=await login('admin')
 let t,s,b,ch
 for(const id of ['a','b','p','t','s','j','ch']){
  const start=Date.now(),page=await login(id),initial=await api(page),rights=initial.shop.rights
  assert.equal(initial.id,id)
  assert(initial.shop.orders.every(o=>o.user===id))
  if(id==='a'){
   assert(rights.course&&!rights.review&&!initial.shop.orders.length)
   assert.equal(await api(page,null,'/session'),200)
   await page.screenshot({path:dir+'/member.png'})
  }
  if(id==='b'){
   b=page
   assert.equal(rights.review.limit-rights.review.used,2)
   assert(initial.shop.prior.length)
   assert.equal(await api(page,null,'/resources'),403)
  }
  if(id==='p'){
   const paid=await buy(page,'group'),order=paid.shop.orders[0].id
   assert.equal((await api(page,{action:'pay',order})).shop.grants.length,1)
   assert.equal((await api(page,{action:'care.request',version:1,consent:true,token:'12345678',reviewId:'fake'})).status,403)
   assert.equal(await api(page,null,'/resources'),200)
   await click(page,'[data-action=logout]')
   assert.equal(await api(page,null,'/session'),403)
   const other=await launch()
   try{const again=await login('p',other);assert.equal((await api(again)).shop.orders[0].status,'paid');assert.equal(await api(again,null,'/session'),200)}finally{await other.close()}
  }
  if(id==='t'){
   t=page
   const paid=await buy(page,'plus')
   assert(paid.shop.rights.course)
   const request={action:'care.request',version:1,reviewId:paid.care.review.id,token:'12345678'}
   assert.equal((await api(page,request)).status,403)
   await page.check('[name=consent]')
   const result=await click(page,'[data-care=request] button')
   const caseId=result.care.cases[0].id
   assert.equal((await api(b,{action:'care.read',caseId})).status,403)
   for(const action of ['start','draft','approve','publish'])assert.equal((await api(admin,{action:'care.'+action,caseId,text:'نمونه'})).status,200)
   await page.reload()
   await page.fill('[data-care=follow] input','پرسش نمونه')
   const follow=await click(page,'[data-care=follow] button')
   assert.equal(follow.care.cases[0].questions.length,1)
   await click(page,'[data-care=revoke] button')
   assert.equal((await api(admin,{action:'care.read',caseId})).status,403)
  }
  if(id==='s'){
   s=page
   const solo=await buy(page,'solo')
   assert(solo.care.review&&!solo.shop.rights.course)
   const bundle=await buy(page,'bundle')
   assert.equal(bundle.shop.rights.course.level,'group')
   assert.equal(bundle.shop.grants.length,3)
  }
  if(id==='j'){
   const order=initial.shop.orders[0].id
   assert.equal(initial.shop.orders[0].status,'manual')
   assert.equal((await api(page,{action:'pay',order})).status,403)
   assert.equal(await api(page,null,'/session'),200)
   assert.equal((await api(page,{action:'order',product:'solo'})).shop.orders[0].status,'ready')
   await admin.reload()
   await admin.fill('[data-shop=resolve] [name=price]','99')
   await admin.fill('[data-shop=resolve] textarea','فقط بررسی نمونه')
   await click(admin,'[data-shop=resolve] button')
   await page.reload()
   await page.getByText(/فقط بررسی نمونه/).first().waitFor()
   const result=await click(page,'[data-order="'+order+'"][data-mode=normal]')
   assert.equal(result.shop.rights.course.id,rights.course.id)
   assert.equal(result.shop.orders.find(o=>o.id===order).price,99)
  }
  if(id==='ch'){
   ch=page
   assert(await page.isVisible('[data-product=group][data-action=order]'))
   const wait=await click(page,'[data-product=plus][data-action=wait]')
   assert.equal(wait.shop.orders[0].price,0)
   assert.equal(wait.shop.grants.length,0)
  }
  const row={id,ms:Date.now()-start,passed:true}
  report.push(row);console.log(row)
 }
 const capacity=async(course,review)=>assert.equal((await api(admin,{action:'capacity',course,review})).status,200)
 await capacity(4,12)
 const order=async(page,product)=>(await api(page,{action:'order',product})).shop.orders.find(o=>o.product===product&&o.status==='ready').id
 const race=await Promise.all([b,ch].map(async p=>[p,await order(p,'group')]))
 assert.deepEqual((await Promise.all(race.map(([page,order])=>api(page,{action:'pay',order})))).map(r=>r.status).sort(),[200,403])
 assert((await Promise.all([api(b),api(ch)])).some(x=>x.shop.products.slice(0,2).every(p=>p.fullCourse)))
 for(const mode of ['late','fail']){
  const id=await order(t,'solo'),pay={action:'pay',order:id,mode}
  const before=(await api(t)).shop.grants.length
  await Promise.all([api(t,pay),api(t,pay)])
  assert.equal((await api(t)).shop.grants.length,before)
  await Promise.all([1,2].map(()=>api(t,{action:'reconcile',order:id})))
  assert.equal((await api(t)).shop.grants.length,before+1)
 }
 assert.deepEqual(errors,[])
 console.log('race + delayed + activation recovery passed',dir)
 writeFileSync(dir+'/report.json',JSON.stringify(report))
}finally{await browser?.close();server.kill()}
