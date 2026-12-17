const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {run,report,load,bounds}=require('./watch.cjs')
const day='2026-12-16',{start,end}=bounds(day)
const folder=fs.mkdtempSync(path.join(__dirname,'mock-'))
test.after(()=>fs.rmSync(folder,{recursive:true}))
let n=0
function fixture(t=Date.now(),age=0){
 return {readAt:t,receivedAt:t,metrics:['index-total','index-equal','usd','gold18'].map((key,i)=>({key,value:100+i,unit:i<2?'index':'toman',sourceAt:t-age,receivedAt:t,state:age?'stale':'ready',sourceTime:'09:00',extra:'do-not-log'}))}
}
async function replay(begin,fn=()=>Response.json(fixture()),file=path.join(folder,String(n++)),stop=()=>false){
 const real=Date.now
 let time=begin,requests=[]
 Date.now=()=>time
 try{
 const summary=await run(day,{file,clock:Date.now,sleep:async ms=>time+=ms,interrupted:stop,
 read:async(url,init)=>{
 assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit')
 assert.ok(['https://arashsafari.org/api/market/headline','https://arashsafari.org/market?view=headlines'].includes(url))
 requests.push(url)
 return fn(requests.length,url)
 }})
 return {summary,events:load(file),requests,file}
 }finally{Date.now=real}
}
test('before open and whole day through exact exclusive close with 450 fixed observations',async()=>{
 const {summary,events,file}=await replay(start-1000)
 assert.equal(events.at(0).started,start);assert.equal(events.at(-1).started,end-60000)
 assert.equal(summary.observed,450);assert.equal(summary.missed,0)
 assert.ok(!fs.readFileSync(file,'utf8').includes('do-not-log'))
})
test('date validation, after close and no catch-up',async()=>{
 assert.throws(()=>bounds('2026-02-31'))
 assert.equal((await replay(end)).requests.length,0)
 assert.equal((await replay(end-100)).requests.length,1)
})
test('503 then fallback then primary recovers',async()=>{
 const {summary:s}=await replay(end-120000,(n)=>n===1?new Response(null,{status:503,headers:{'x-vercel-id':'fixture-id'}}):n===2?new Response('<section data-market-pulse-v1="'+encodeURIComponent(JSON.stringify(fixture()))+'"></section>',{headers:{'content-type':'text/html'}}):Response.json(fixture()))
 assert.equal(s.requests503[0].id,'fixture-id');assert.equal(s.fallbackUsable,1)
 assert.equal(s.failedReadings,0);assert.equal(s.primaryFailureRuns[0].transitionWindowMs,60000)
})
test('malformed 200 HTML after 503 is not a recovery, retains last values as unavailable',async()=>{
 const {summary:s,events}=await replay(end-120000,n=>n===1?Response.json(fixture()):n===2?new Response(null,{status:503}):new Response('<html></html>',{headers:{'content-type':'text/html'}}))
 assert.equal(s.failedBoth,1);assert.equal(s.unavailableReadRuns[0].firstGoodAfter,null)
 assert.equal(events[1].rows[0].value,100)
 assert.ok(events[1].rows.every(r=>!r.fresh))
})
test('bounded sampled failure, not a claim of continuous downtime',async()=>{
 const {summary:s}=await replay(end-180000,n=>n===2||n===3?new Response(null,{status:503}):Response.json(fixture()))
 assert.equal(s.unavailableReadRuns[0].possibleContinuousMaximumMs,120000)
 assert.equal(s.continuousDowntimeMs,null)
})
test('authorization refusal stops collection across restart',async()=>{
 const a=await replay(end-180000,()=>new Response(null,{status:403}))
 assert.equal(a.requests.length,1)
 const b=await replay(end-120000,undefined,a.file)
 assert.equal(b.requests.length,0)
})
test('retry-after and no immediate fallback',async()=>{
 const a=await replay(end-180000,n=>n===1?new Response(null,{status:503,headers:{'retry-after':'120'}}):Response.json(fixture()))
 assert.equal(a.requests.length,2);assert.equal(a.summary.fallbackAttempts,0)
 assert.equal(a.events[1].started-a.events[0].started,120000)
})
test('resume interrupted run without repeated slot, incomplete line is preserved',async()=>{
 let stop=false
 const a=await replay(end-180000,()=>{stop=true;return Response.json(fixture())},undefined,()=>stop)
 const b=await replay(end-180000,undefined,a.file)
 assert.equal(b.requests.length,2);assert.equal(b.summary.observed,3)
 fs.appendFileSync(a.file,'{');assert.throws(()=>load(a.file),/Incomplete/)
})
test('old source clock and regression remain stale',async()=>{
 const a=await replay(end-120000,n=>Response.json(fixture(Date.now(),n===2?3600000:0)))
 assert.equal(a.summary.metrics.usd.counts.stale,1)
})

