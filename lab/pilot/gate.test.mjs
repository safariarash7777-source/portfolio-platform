import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import next from 'next/server.js'
const source=readFileSync(new URL('../../middleware.ts',import.meta.url),'utf8')
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const origin='https://pilot.example'
async function check(path,role,isolated=true){
 const mod={}
 const db={auth:{getUser:async()=>({data:{user:role?{id:'sample'}:null}})},
 from:()=>db,select:()=>db,eq:()=>db,maybeSingle:async()=>({data:{role},error:role==='fault'})}
 runInNewContext(js,{exports:mod,URL,AbortController,setTimeout,clearTimeout,
 process:{env:{NEXT_PUBLIC_PILOT_562:isolated?'isolated':'',NEXT_PUBLIC_APP_URL:origin}},
 require:name=>name==='next/server'?next:{createServerClient:()=>db,authSessionFailure:()=>null,
 accountEntryHref:(_,dest)=>'/login?next='+encodeURIComponent(dest)}})
 return mod.middleware(new next.NextRequest(origin+path,{headers:{host:'pilot.example'}}))
}
test('financial permissions distinguish service managers, members, missing roles and outages',async()=>{
 for(const route of ['portfolio/debts','portfolio/holdings','portfolio/holdings/scope','personal-finance/cash-flow','personal-finance/installments']){
  for(const [role,status] of [['user',200],['admin',403],[null,401],['fault',503],['other',403]])
   assert.equal((await check('/api/'+route,role)).status,status)
 }
})
test('desk remains outside pilot, membership and service destinations are separate',async()=>{
 for(const role of ['admin','user',null])assert.equal((await check('/admin/desk',role)).status,404)
 assert.equal((await check('/api/admin/desk/preferences','admin')).status,404)
 assert.equal((await check('/admin/services','user')).headers.get('location'),origin+'/dashboard')
 assert.equal((await check('/dashboard/holdings','admin')).headers.get('location'),origin+'/admin/services')
 assert.equal((await check('/admin/services','admin')).status,200)
 assert.equal((await check('/admin/desk','admin',false)).status,200)
 assert.equal((await check('/admin/desk','user',false)).headers.get('location'),origin+'/dashboard')
 assert.equal((await check('/admin/desk',null,false)).headers.get('location'),origin+'/login?next=%2Fadmin%2Fdesk')
})
