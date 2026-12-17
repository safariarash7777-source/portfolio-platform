import test from "node:test";
import assert from "node:assert/strict";
import { atDisplay, encodeRibbon, pollHeadline, readRibbon, reconcileHeadline } from "./headline-poll";
import { buildStoredMarketHeadline } from "./stored-headlines";

const now = Date.parse("2026-12-14T08:31:26Z");
const base = buildStoredMarketHeadline({
  receivedAt: now, indices: { total: 10104553.4, equalWeight: 3134882.82, date: "1405-09-23", time: "12:01:00" },
  currency: [{ id: "USD", price: 287650, unit: "toman", sourceDate: "1405/09/23", sourceTime: "12:00" }],
  gold: [{ id: "IR_GOLD_18K", price: 25082600, unit: "toman", sourceDate: "1405/09/23", sourceTime: "12:00" }],
}, now);
const html = '<section data-market-pulse-v1="' + encodeRibbon(base) + '"></section>';
const signal = new AbortController().signal;

function stamp(init?: RequestInit, at = now) {
  return { "x-market-check": new Headers(init?.headers).get("x-market-check") ?? "", "x-market-now": String(at) };
}
test("503 uses one same-origin passive stored read with original prices, units and clocks", async () => {
  const paths: string[] = [];
  const result = await pollHeadline(signal, async (path, init) => {
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.redirect, "error");
    paths.push(String(path));
    return paths.length === 1 ? new Response("", { status: 503, headers: stamp(init) }) : new Response(html, { headers: { "content-type": "text/html; charset=UTF-8" } });
  });
  assert.deepEqual(paths, ["/api/market/headline", "/market?view=headlines"]);
  assert.deepEqual(result, base);
  assert.ok(result.metrics.every(item => item.state === "ready"));
});

test("successful primary, authorization, rate controls and abort never start a second request", async () => {
  for (const status of [200, 401, 403, 429, 503]) {
    let calls = 0;
    const run = pollHeadline(signal, async (_, init) => {
      calls++;
      return Response.json(base, { status, headers: status === 503 ? { "retry-after": "70" } : stamp(init) });
    });
    if (status === 200) assert.deepEqual(await run, base);
    else await assert.rejects(run);
    assert.equal(calls, 1);
  }
  let sent = false;
  await assert.rejects(pollHeadline(AbortSignal.abort(), async () => { sent = true; return Response.json(base); }));
  assert.equal(sent, false);
});

test("invalid, missing, ambiguous or empty snapshots cannot replace the last reading", async () => {
  assert.throws(() => readRibbon("<section>۱۰۰</section>"));
  assert.throws(() => readRibbon(html + html));
  for (const invalid of [
    { ...base, receivedAt: null },
    { ...base, metrics: [...base.metrics.slice(1), base.metrics[1]] },
    { ...base, metrics: base.metrics.map(row => ({ ...row, value: null, state: "unavailable" })) },
    { ...base, metrics: base.metrics.map(row => ({ ...row, unit: "rial" })) },
    { ...base, metrics: base.metrics.map(row => ({ ...row, sourceAt: now + 86400000 })) },
  ]) await assert.rejects(pollHeadline(signal, async () => Response.json(invalid)));
});

test("partial regression keeps only the affected item as historical and lets the others advance", async () => {
  const next = structuredClone(base);
  next.readAt += 60000;
  next.receivedAt = next.readAt;
  next.metrics[2].sourceAt = now - 900000;
  next.metrics[2].value = 1;
  next.metrics[3].value = 25090000;
  const result = reconcileHeadline(base, await pollHeadline(signal, async (_, init) => Response.json(next, { headers: stamp(init, next.readAt) })));
  assert.deepEqual(result.metrics[2], { ...base.metrics[2], state: "stale" });
  assert.deepEqual(result.metrics[3], next.metrics[3]);
  assert.ok(reconcileHeadline(next, base).metrics.every(row => row.state === "stale"));
  next.readAt += 1800000;
  next.metrics[2].value = null;
  next.metrics[2].state = "unavailable";
  assert.equal(reconcileHeadline(base, next).metrics[2].value, base.metrics[2].value);
  assert.equal(reconcileHeadline(base, next).metrics[2].state, "stale");
});

test("three hour old internally consistent response cannot claim fresh at either boundary", async () => {
  for (const withHeaders of [true, false]) {
    const value = await pollHeadline(signal, async (_, init) => Response.json(base,
      { headers: withHeaders ? stamp(init, now + 10800000) : {} }));
    for (const snapshot of [value, reconcileHeadline(null, value), reconcileHeadline(null, base)]) {
      assert.equal(snapshot.metrics.filter(r => r.state === "ready").length, 0);
      assert.deepEqual(snapshot.metrics.map(r => r.value), base.metrics.map(r => r.value));
    }
  }
});
test("moving device time neither revives the cache nor stales a current server response", async () => {
  const saved = Date.now;
  try {
    for (const delta of [-10800000, 10800000, 86400000]) {
      Date.now = () => now + delta;
      const good = await pollHeadline(signal, async (_, init) => Response.json(base, {headers: stamp(init)}));
      assert.ok(atDisplay(good).metrics.every(r => r.state === "ready"));
      const old = await pollHeadline(signal, async (_, init) => Response.json(base, {headers: stamp(init, now+10800000)}));
      assert.ok(old.metrics.every(r => r.state === "stale"));
    }
  } finally { Date.now = saved; }
});
test("replayed headers, Age, cache hit, read TTL, and clock ahead never mark fresh", async () => {
  for (const variant of ["nonce","age","hit","elapsed","future"]) {
    const value = await pollHeadline(signal, async (_, init) => {
      const headers = new Headers(stamp(init, now+(variant==="elapsed"?120000:variant==="future"?-10000:0)));
      if (variant==="nonce") headers.set("x-market-check","replayed");
      if (variant==="age") headers.set("Age","1");
      if (variant==="hit") headers.set("x-vercel-cache","HIT");
      return Response.json(base,{headers});
    });
    assert.ok(value.metrics.every(r=>r.state==="stale"));
  }
});
test("an older reply after a newer one cannot roll the values back",async()=>{
  const fresh = structuredClone(base);
  fresh.readAt += 55000;
  fresh.metrics[2].value = 290000;
  const old = await pollHeadline(signal,async (_,init)=>Response.json(base,{headers:stamp(init)}));
  const result = reconcileHeadline(fresh,old);
  assert.equal(result.metrics[2].value,290000);
  assert.equal(result.metrics[2].state,"stale");
});
test("a 503 fallback with old or absent server clock retains historical prices only",async()=>{
  for(const time of [0,now+10800000]){
    const value=await pollHeadline(signal,async(path,init)=>String(path).startsWith("/api")
      ? new Response("",{status:503,headers:stamp(init,time)}) : new Response(html,{headers:{"content-type":"text/html"}}));
    assert.ok(value.metrics.every(r=>r.state==="stale"));
  }
});
test("closed source is explicit and applies only to indices",()=>{
  const x = buildStoredMarketHeadline({receivedAt:now, indices:{total:42,equalWeight:24,state:"بسته",date:"1405-09-23",time:"12:01:00"}},now);
  assert.deepEqual(x.metrics.map(r=>!!r.marketClosed),[true,true,false,false]);
});

test("server-side refresh failure and a rewritten readAt do not hide age on either route", async () => {
  for (const extra of [{cacheAgeMs: 10800000}, {refreshFailed: true}, {cacheAgeMs: -1}]) {
    const data = { ...base, ...extra };
    for (const fallback of [true,false]) {
      const result = await pollHeadline(signal, async (path,init) => {
        if (!fallback) return Response.json(data,{headers:stamp(init)});
        if (String(path).startsWith("/api")) return new Response("",{status:503,headers:stamp(init)});
        return new Response('<section data-market-pulse-v1="'+encodeRibbon(data)+'"></section>',{headers:{"content-type":"text/html"}});
      });
      assert.ok(result.metrics.every(r=>r.state==="stale"));
    }
  }
});
