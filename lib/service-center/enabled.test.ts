import {test} from "node:test";
import assert from "node:assert/strict";
import {servicesEnabled} from "./enabled";

test("preview requires an isolated target and refuses main domain and production",()=>{
 const before=process.env;
 try{
  const url="https://synthetic.invalid";
  process.env={...before,VERCEL_ENV:"preview",NEXT_PUBLIC_SUPABASE_URL:url,SERVICE_CENTER_TEST_URL:url,
   SERVICE_CENTER_TEST_KEY:"test-only",SERVICE_CENTER_MODE:"synthetic-only",NEXT_PUBLIC_APP_URL:url};
  assert(servicesEnabled());
  for(const origin of ["https://arashsafari.org","https://www.arashsafari.org","http://test.invalid","invalid"]){
    process.env.NEXT_PUBLIC_APP_URL=origin;
    assert(!servicesEnabled());
  }
  process.env.NEXT_PUBLIC_APP_URL=url;
  process.env.SERVICE_CENTER_TEST_URL="https://other.invalid";
  assert(!servicesEnabled());
  process.env.SERVICE_CENTER_TEST_URL=url;
  process.env.VERCEL_ENV="production";
  assert(!servicesEnabled());
 }finally{process.env=before}
});
