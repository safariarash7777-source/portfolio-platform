import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'

const require = createRequire(import.meta.url)
const js=ts.transpileModule(readFileSync(new URL('../../components/admin/AdminShell.tsx',import.meta.url),'utf8'),{
 compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText
function menus(mode,services){
 const out={}
 const mocks={
  'next/navigation':{usePathname:()=>'/admin/services',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({})},
  'next/link':'a','@/components/ui/Logo':()=>null,'@/lib/supabase/client':{},
  '@/components/dashboard/MemberLogout':()=>React.createElement('button',null,'خروج')
 }
 new Function('require','exports','process',js)(n=>n.endsWith('.css')?{}:mocks[n]??require(n),out,{env:{NEXT_PUBLIC_PILOT_562:mode}})
 const body=renderToStaticMarkup(React.createElement(out.default,{services,userEmail:''}))
 return [...body.matchAll(/<nav\b[^>]*>(.*?)<\/nav>/gs)].map(([_,nav])=>[...nav.matchAll(/href="([^"]+)"/g)].map(m=>m[1]))
}
test('isolated sidebar and drawer expose only service management when enabled',()=>{
 assert.deepEqual(menus('isolated',true),[['/admin/services'],['/admin/services']])
 assert.deepEqual(menus('isolated',false),[[],[]])
})
test('ordinary navigation retains all management categories in both menus',()=>{
 for(const enabled of [true,false]){
  const nav=menus('',enabled)
  assert.equal(nav.length,2)
  for(const links of nav){
   for(const path of ['desk','research','consultation','users','webinars','health','overview'])assert(links.includes('/admin/'+path))
   assert.equal(links.includes('/admin/services'),enabled)
  }
 }
})