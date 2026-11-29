// Low-volume document worker for an operator host with direct publisher access.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,renameSync,existsSync,mkdirSync} from 'node:fs';
import {homedir,networkInterfaces} from 'node:os';
import {request as httpsRequest} from 'node:https';
import {Readable} from 'node:stream';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {classifyAnnouncement,downloadAndParse,buildParsedReportRow} from '../../relay/codal.mjs';
import {codalAccess} from '../../relay/codal-source-access.mjs';
import {monthlyDecisionTypeWithoutWorkbook} from '../../relay/codal-statement-source.mjs';

const [target,port,key,networkInterface] = process.argv.slice(2);
const localAddress=networkInterfaces()[networkInterface]?.find(ip=>ip.family==='IPv4'&&!ip.internal)?.address;
if(networkInterface && !localAddress) throw Error('Document network unavailable');
if (!target || !port || !key) throw Error('Expected SSH destination, port and identity file');
const remoteProgram = readFileSync(new URL('./codal-network-worker.py',import.meta.url)).toString('base64');
function remote(input) {
  const command = "python3 -c \"import base64;exec(base64.b64decode('"+remoteProgram+"'))\"";
  return JSON.parse(execFileSync('ssh',[...(localAddress?['-b',localAddress]:[]),'-o','BatchMode=yes','-o','ConnectTimeout=8','-i',key,
    '-p',port,target,command],{input:JSON.stringify(input),encoding:'utf8',timeout:65000,maxBuffer:4194304}));
}
const dir=join(homedir(),'.codex','codal-document-worker');
mkdirSync(dir,{recursive:true});
const file=join(dir,'state.json');
const state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{hold:0,retry:{}};
function save(){
  writeFileSync(file+'.tmp',JSON.stringify(state));
  renameSync(file+'.tmp',file);
}
codalAccess.restore(state.hold);
codalAccess.check();
for(const [id,until] of Object.entries(state.retry)) if(until<=Date.now()) delete state.retry[id];
const list=remote({action:'list',ignored:Object.keys(state.retry).map(Number),archiveCursor:state.archiveCursor??0});
const nativeFetch=globalThis.fetch;
globalThis.fetch=(url,init={})=>{
  const parsed=new URL(url);
  if(parsed.protocol!=='https:' || !['codal.ir','www.codal.ir','excel.codal.ir'].includes(parsed.hostname)
    || parsed.username || parsed.password || parsed.port) throw Error('Unexpected document host');
  if(!localAddress) return nativeFetch(url,{...init,redirect:init.redirect??'error'});
  return new Promise((resolve,reject)=>{
    const req=httpsRequest(parsed,{localAddress,family:4,method:init.method??'GET',headers:init.headers,
      signal:init.signal},incoming=>{
      const status=incoming.statusCode;
      if(status>=300 && status<400 && init.redirect!=='manual'){
        incoming.destroy();reject(Error('Unexpected document redirect'));return;
      }
      const response=new Response(Readable.toWeb(incoming),{status,headers:incoming.headers});
      Object.defineProperty(response,'url',{value:parsed.href});
      resolve(response);
    });
    req.on('error',reject);
    req.end(init.body instanceof URLSearchParams?init.body.toString():init.body);
  });
};
for(const a of list.slice(0,6)){
  const kind=classifyAnnouncement(a);
  try{
    let rejection;
    const hasSource=a.link_excel || (kind==='ن-۳۰' && monthlyDecisionTypeWithoutWorkbook(a.link,a.link_excel)!==null);
    const data=kind && hasSource && await downloadAndParse(a,kind,()=>{},event=>{rejection=event.reason});
    if(data){
      const row=buildParsedReportRow(a,kind,data);
      const result=remote({action:'store',id:a.id,row});
      state.lastStored={filing:a.id,report:result.id,symbol:a.l18,at:new Date().toISOString()};
      console.log(JSON.stringify({filing:a.id,symbol:a.l18,stored:result.id,period:data.period_end,amount:data.period_total_amount,unit:data.unit}));
    } else {
      state.retry[a.id]=Date.now()+24*3600000;
      console.log(JSON.stringify({filing:a.id,rejection:rejection??'unsupported'}));
    }
  } catch(error){
    const message=String(error.message);
    state.hold=Math.max(codalAccess.snapshot(),/429/.test(message)?Date.now()+6*3600000:0);
    state.retry[a.id]=Date.now()+3600000;
    save();
    throw error;
  }
  state.lastCompletedFiling=a.id;
  if(a.archive) state.archiveCursor=a.id;
  state.lastAttemptAt=new Date().toISOString();
  save();
  await delay(2200);
}
