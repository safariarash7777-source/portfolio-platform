import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { readBrowserSymbolHistory } from "./monthly-history.browser";

// The response digest binds browser fallback to the same stored database as the server.
test("a symbol fallback refuses a different binding and restricts every anonymous read to the requested issuer", async t => {
  const url = "https://example.test/compact";
  const anon = "header." + Buffer.from(JSON.stringify({role:"anon",iss:"supabase",exp:2_000_000_000})).toString("base64url") + ".test";
  const original = [process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY];
  process.env.NEXT_PUBLIC_SUPABASE_URL=url;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY=anon;
  t.after(() => {
    for (const [i,key] of ["NEXT_PUBLIC_SUPABASE_URL","NEXT_PUBLIC_SUPABASE_ANON_KEY"].entries()) {
      if (original[i] === undefined) delete process.env[key]; else process.env[key]=original[i];
    }
  });
  const requests:string[]=[];
  t.mock.method(globalThis,"fetch",async (input:string, init:RequestInit) => {
    const request=new URL(input);
    assert.equal(request.origin,"https://example.test");
    assert.equal(request.searchParams.get("symbol"),"eq.شبندر");
    assert.equal(init.credentials,"omit");
    assert.equal(init.redirect,"error");
    requests.push(request.pathname);
    return Response.json([]);
  });
  const signal=new AbortController().signal;
  await assert.rejects(readBrowserSymbolHistory("شبندر","1405-08","f".repeat(64),signal),/binding changed/);
  assert.equal(requests.length,0);
  const matching=createHash("sha256").update(JSON.stringify([url,anon])).digest("hex");
  const history=await readBrowserSymbolHistory("شبندر","1405-08",matching,signal);
  assert.deepEqual(requests.sort(),["/compact/rest/v1/codal_feed","/compact/rest/v1/codal_reports"]);
  assert.equal(history.symbol,"شبندر");
  assert.deepEqual(history.points,[]);
});