const fs=require('node:fs'),path=require('node:path')
const {sample}=require('./monitor.cjs')
const {setTimeout:wait}=require('node:timers/promises')
const base='https://arashsafari.org'
const period=60000
const routes=['/api/market/headline','/market?view=headlines']
function bounds(day){
 if(!/^20\d\d-\d\d-\d\d$/.test(day))throw Error('Use YYYY-MM-DD')
 const start=Date.parse(day+'T08:30:00+03:30')
 if(!Number.isFinite(start)||new Date(start).toISOString().slice(0,10)!==day)throw Error('Invalid date')
 return {start,end:start+450*period}
}
function incidents(events,ok){
 let lastGood=null,bad=null,result=[]
 for(const e of events){
  if(ok(e)){
   if(bad){result.push({...bad,firstGoodAfter:e.completed,transitionWindowMs:e.completed-bad.lastFailure,possibleContinuousMaximumMs:lastGood==null?null:e.completed-lastGood});bad=null}
   lastGood=e.completed
  }else{
   bad??={lastGoodBefore:lastGood,firstFailure:e.completed,count:0}
   bad.lastFailure=e.completed;bad.count++
  }
 }
 if(bad)result.push({...bad,firstGoodAfter:null,transitionWindowMs:null,possibleContinuousMaximumMs:null})
 return result
}
function quantiles(events){
 const a=events.map(e=>e.ms).sort((a,b)=>a-b);
 return {n:a.length,p50Ms:a[Math.ceil(.50*a.length)-1]??null,p95Ms:a[Math.ceil(.95*a.length)-1]??null}
}
function classify(e){
 if(e.route!=='failed')return e.route;
 if(e.failure)return e.failure;
 const c=e.calls.at(-1);
 return c.timeout?'deadline':c.status===200?'http200-incomplete':c.status==null?'no-headers-unclassified':'http-error';
}
function quality(events){
 const accepted=events.filter(e=>e.route!=='failed');
 const complete=accepted.filter(e=>e.rows.length===4&&e.rows.every(r=>r.value>0&&r.receivedAt>0&&r.sourceAt>0));
 const allFresh=complete.filter(e=>e.rows.every(r=>r.fresh));
 return {observed:events.length,contractReads:accepted.length,complete:complete.length,allFresh:allFresh.length,
   acceptedPct:events.length?100*accepted.length/events.length:null,completePct:events.length?100*complete.length/events.length:null,
   allFreshPct:events.length?100*allFresh.length/events.length:null,
   elapsed:{all:quantiles(events),accepted:quantiles(accepted),complete:quantiles(complete),failed:quantiles(events.filter(e=>e.route==='failed'))},
   classification:events.reduce((a,e)=>{const k=classify(e);a[k]=(a[k]||0)+1;return a},Object.create(null)),
   displayOnly:events.filter(e=>e.displayEvidence?.kind==='legacy-display-only').length};
}
function report(day,events){
 const {start,end}=bounds(day)
 if(events.some((e,i)=>e.started<start||e.started>=end||e.completed<e.started||i&&e.started<events[i-1].completed))throw Error('invalid day or sequence')
 const slots=new Set(events.map(e=>Math.floor((e.started-start)/period)))
 const failed=events.filter(e=>e.route==='failed')
 const asOf=Math.min(end,Math.max(start,Date.now(),events.at(-1)?.completed??start))
 const t=[start,...events.map(e=>e.started),asOf]
 const due=Math.min(450,Math.floor((asOf-start)/period))
 const missed=Array.from({length:due},(_,i)=>i).filter(i=>!slots.has(i)).length
 return {quality:quality(events),day,timezone:'Asia/Tehran',start,end,expected:450,observed:slots.size,missed,pending:450-missed-slots.size,asOf,
 maxStartGapMs:Math.max(...t.slice(1).map((v,i)=>v-t[i])),
 primaryFailureRuns:incidents(events,e=>e.route==='primary'),unavailableReadRuns:incidents(events,e=>e.route!=='failed'),
 failedReadings:failed.length,failedBoth:failed.filter(e=>e.calls.length===2).length,
 requests503:events.flatMap(e=>e.calls.filter(c=>c.status===503)),
 fallbackAttempts:events.filter(e=>e.calls.length===2).length,fallbackUsable:events.filter(e=>e.route==='fallback').length,
 metrics:Object.fromEntries(['index-total','index-equal','usd','gold18'].map(key=>{
   const counts={}
   for(const e of events){const row=e.rows.find(r=>r.key===key);counts[row.status]=(counts[row.status]||0)+1}
   return [key,{counts,notFreshRuns:incidents(events,e=>e.rows.some(r=>r.key===key&&r.fresh))}]
 })),continuousDowntimeMs:null,browserVerification:null,commitTimes:null}
}
function load(file){
 if(!fs.existsSync(file))return []
 const raw=fs.readFileSync(file,'utf8')
 if(raw&&!raw.endsWith('\n'))throw Error('Incomplete final observation, preserve and reconcile before continuing')
 return raw.split('\n').filter(Boolean).map(s=>JSON.parse(s))
}
function commit(file,obj){
 const fd=fs.openSync(file,'a',0o600)
 try{fs.writeFileSync(fd,JSON.stringify(obj)+'\n');fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}
async function run(day,{file,read,clock=Date.now,sleep=wait,interrupted=()=>false}){
 const {start,end}=bounds(day)
 const prior=load(file);report(day,prior)
 let previous=prior.at(-1)?.next??null
 let next=start
 if(prior.length)next=Math.max(next,prior.at(-1).started+period,prior.at(-1).resumeAt??0)
 while(clock()<end&&!interrupted()&&next<end){
  if(clock()<next){await sleep(Math.min(1000,next-clock()));continue}
  const index=Math.floor((clock()-start)/period)
  if(index<0||index>=450)break
  let hold=0,stop=false
  const restricted=async(route,init)=>{
   if(!routes.includes(route)||clock()>=end||clock()<start||interrupted()||stop||hold>clock())throw Error('outside permit or window')
   const response=await read(base+route,{method:'GET',signal:init.signal,redirect:'error',credentials:'omit',cache:'no-store',headers:{Accept:init.headers.Accept}})
   const header=response.headers.get('retry-after')
   if(header!=null){
    const until=/^\d+$/.test(header)?clock()+Number(header)*1000:Date.parse(header)
    if(!Number.isSafeInteger(until)||until<=clock())stop=true
    else hold=until
   }
   if([401,403,429].includes(response.status))stop=true
   return response
  }
  const obs=await sample(restricted,previous)
  if(stop)obs.resumeAt=end
  else if(hold)obs.resumeAt=hold
  // Only public headline fields, never HTML, arbitrary response properties or headers.
  if(obs.next){
   const {receivedAt,readAt,metrics}=obs.next
   obs.next={receivedAt,readAt,metrics:metrics.map(({key,unit,value,state,sourceAt,receivedAt})=>({key,unit,value,state,sourceAt,receivedAt}))}
  }
  commit(file,obs);prior.push(obs);previous=obs.next
  next=Math.max(start+(index+1)*period,obs.started+period,obs.resumeAt??0)
 }
 return report(day,prior)
}
if(require.main===module){
 const [mode,day]=process.argv.slice(2)
 bounds(day)
 const file=path.join(__dirname,day+'.jsonl')
 if(mode==='report')console.log(JSON.stringify(report(day,load(file)),null,2))
 else if(mode==='observe-stored-only'){
  const lock=file+'.lock',fd=fs.openSync(lock,'wx',0o600)
  const close=()=>{fs.closeSync(fd);fs.unlinkSync(lock)}
  let stopped=false;process.on('SIGINT',()=>{stopped=true})
  run(day,{file,read:fetch,interrupted:()=>stopped}).then(v=>console.log(JSON.stringify(v,null,2))).catch(()=>{console.error('observation incomplete');process.exitCode=1}).finally(close)
 }else throw Error('Explicit command required')
}
module.exports={bounds,run,report,load,incidents,quality,classify}

