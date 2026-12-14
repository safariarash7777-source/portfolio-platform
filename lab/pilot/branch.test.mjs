import test from "node:test"
import assert from "node:assert/strict"
import build from "../../lib/pilot-build.js"
const url="https://yxqqjzvgillublyzrslk.supabase.co"
const env={VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"codex/member-pilot-dec13",
 VERCEL_URL:"pilot-example.vercel.app",SERVICE_CENTER_MODE:"synthetic-only",
 SERVICE_CENTER_TEST_URL:url,SERVICE_CENTER_TEST_KEY:"dummy",NEXT_PUBLIC_SUPABASE_URL:url,
 NEXT_PUBLIC_SUPABASE_ANON_KEY:"sb_publishable_fake",NEXT_PUBLIC_LIARA_API_URL:"https://other.invalid",
 NEXT_PUBLIC_LIARA_ANON_KEY:"another"}
test("pilot pins Auth, store and deployment, without publishing private variables",()=>{
 assert.deepEqual(build(env),{NEXT_PUBLIC_APP_URL:"https://pilot-example.vercel.app",NEXT_PUBLIC_PILOT_562:"isolated",
 NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_ANON_KEY:env.NEXT_PUBLIC_SUPABASE_ANON_KEY})
})
test("fail closed on inherited wrong database, branch, environment or missing key",()=>{
 for(const key of Object.keys(env).filter(k=>!k.includes("LIARA"))) {
  const invalid = key === "SERVICE_CENTER_TEST_KEY" ? "" : "wrong"
  assert.throws(()=>build({...env,[key]:invalid}))
 }
 assert.equal(build({VERCEL_ENV:"production"}),null)
 assert.equal(build({}),null)
})
