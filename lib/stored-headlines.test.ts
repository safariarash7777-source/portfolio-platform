import test from "node:test";
import assert from "node:assert/strict";
import { buildStoredMarketHeadline, readStoredHeadlines } from "./stored-headlines";

const readAt = Date.parse("2026-12-01T09:30:00Z");
const receivedAt = Date.parse("2026-12-01T09:27:00Z");
const indices = { total: 9172454.59, equalWeight: 2736336.82, totalChange: -9727.26, equalWeightChange: 19469.53, date: "1405-09-10", time: "12:56:39" };
const usd = { id: "USD", price: 295021, unit: "toman", sourceDate: "1405/09/10", sourceTime: "12:50" };
const gold18 = { id: "IR_GOLD_18K", price: 25825500, unit: "toman", sourceDate: "1405/09/10", sourceTime: "12:56" };
const snapshot = {
  receivedAt, indices, currency: [usd], gold: [gold18],
  quality: { version: 1, state: "complete", families: Object.fromEntries(
    ["indices", "currency", "gold"].map(family => [family, { state: "received", receivedAt }]),
  ) },
};

test("four exact values preserve source clocks independently of when the batch arrived", () => {
  const output = buildStoredMarketHeadline(snapshot, readAt);
  assert.equal(output.receivedAt, receivedAt);
  assert.deepEqual(output.metrics.map(row => [row.key, row.value, row.unit, row.state, new Date(row.sourceAt!).toISOString()]), [
    ["index-total", 9172454.59, "index", "ready", "2026-12-01T09:26:39.000Z"],
    ["index-equal", 2736336.82, "index", "ready", "2026-12-01T09:26:39.000Z"],
    ["usd", 295021, "toman", "ready", "2026-12-01T09:20:00.000Z"],
    ["gold18", 25825500, "toman", "ready", "2026-12-01T09:26:00.000Z"],
  ]);
});

test("wrong units, invalid clocks, absent fields and old source quotes remain distinguishable", () => {
  const output = buildStoredMarketHeadline({
    ...snapshot, indices: { ...indices, equalWeight: 0, date: "invalid" },
    currency: [{ ...usd, unit: "usd" }],
    gold: [{ ...gold18, sourceDate: "1405/09/09" }],
  }, readAt);
  assert.deepEqual(output.metrics.map(row => [row.value, row.state]), [
    [9172454.59, "unknown-time"], [null, "unavailable"], [null, "unavailable"], [25825500, "stale"],
  ]);
});

test("one projected database GET and explicit failures with no provider fallback", async () => {
  let calls = 0;
  const environment = { url: "https://db.example.test/liara-preview", anon: "test-anon" };
  const read: typeof fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(url.pathname, "/liara-preview/rest/v1/ir_market_snapshots");
    assert.equal(url.searchParams.get("key"), "eq.latest");
    assert.match(url.searchParams.get("select") ?? "", /indices:payload->indices/);
    assert.doesNotMatch(url.searchParams.get("select") ?? "", /stocks|funds|options/);
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.equal(new Headers(init?.headers).get("apikey"), "test-anon");
    return Response.json([snapshot]);
  };
  assert.equal((await readStoredHeadlines({ environment, read })).metrics[0].value, 9172454.59);
  assert.equal(calls, 1);
  await assert.rejects(readStoredHeadlines({ environment, read: async () => Response.json([], { status: 401 }) }), /unavailable/);
  await assert.rejects(readStoredHeadlines({ environment, read: async () => Response.json([]) }), /unavailable/);
});

import { createHeadlineReader } from "./headline-cache";

test("first caller after inactivity waits for the new batch, concurrent readers share it", async () => {
  let clock = readAt;
  const read = createHeadlineReader(() => clock);
  let calls = 0;
  const load = async () => {
    calls++;
    return buildStoredMarketHeadline({ ...snapshot, receivedAt: clock }, clock);
  };
  await read("a", load);
  clock += 29999;
  assert.equal((await read("a", load)).cacheAgeMs, 29999);
  clock += 1800000;
  const results = await Promise.all(Array.from({ length: 10 }, () => read("a", load)));
  assert.equal(calls, 2);
  assert.ok(results.every(x => x.receivedAt === clock && x.cacheAgeMs === 0));
  assert.equal(results[0].metrics[0].state, "stale");
});

test("failed refresh cannot mark retained data fresh or leak across bindings", async () => {
  let clock = readAt;
  const read = createHeadlineReader(() => clock);
  const load = async () => buildStoredMarketHeadline(snapshot, clock);
  const fail = async () => { throw Error("offline"); };
  await read("a", load);
  clock += 30000;
  const fallback = await read("a", fail);
  assert.ok(fallback.refreshFailed && fallback.metrics.every(row => row.state === "stale"));
  clock += 5000;
  assert.equal((await read("a", load)).metrics[0].state, "ready");
  await assert.rejects(read("b", fail), /unavailable/);
});

test("freshness expires on a cache hit even if the source is unchanged", async () => {
  let clock = readAt + 1199999;
  const read = createHeadlineReader(() => clock);
  const load = async () => buildStoredMarketHeadline(snapshot, clock);
  assert.equal((await read("a", load)).metrics[2].state, "ready");
  clock += 1;
  assert.equal((await read("a", load)).metrics[2].state, "stale");
});

test("different route instances share a projection without renewing its timestamps", async () => {
  let clock = readAt;
  const page = createHeadlineReader(() => clock), api = createHeadlineReader(() => clock);
  const old = buildStoredMarketHeadline(snapshot, readAt);
  let current = old;
  const shared = async () => current;
  assert.equal((await page("prod", shared)).retained, false);
  clock += 30000;
  const fallback = await api("prod", shared);
  assert.equal(fallback.cacheAgeMs, 30000);
  assert.equal(fallback.retained, true);
  assert.equal(fallback.refreshFailed, false);
  assert.equal(fallback.metrics[2].sourceAt, old.metrics[2].sourceAt);
  assert.equal(fallback.receivedAt, receivedAt);
  assert.ok(fallback.metrics.every(m => m.state === "stale"));
  clock += 1000;
  current = buildStoredMarketHeadline(snapshot, clock);
  assert.equal((await api("prod", shared)).cacheAgeMs, 0);
  assert.equal((await page("prod", shared)).retained, false);
});

test("rejection, incomplete data, time rollback and fallback expiry are explicit", async () => {
  let clock = readAt + 30000;
  const read = createHeadlineReader(() => clock);
  const mixed = buildStoredMarketHeadline({...snapshot, gold: [], currency: [{...usd,sourceDate:null}]}, readAt);
  const cached = await read("a", async () => mixed);
  assert.deepEqual(cached.metrics.map(m => m.state), ["stale", "stale", "unknown-time", "unavailable"]);
  assert.equal(cached.metrics[3].value, null);
  const older = await read("a", async () => buildStoredMarketHeadline(snapshot,readAt - 1000));
  assert.equal(older.metrics[3].value,null);
  assert.equal(older.refreshFailed,true);
  clock = readAt + 1_800_000;
  await assert.rejects(read("a", async () => mixed), /unavailable/);
  await assert.rejects(read("other", async () => ({...mixed,readAt:clock+1})), /unavailable/);
});

import { readSharedProjection } from "./headline-cache";

test("the first visitor after thirty minutes joins revalidation, including a failed attempt", async () => {
  const clock = readAt + 1_900_000;
  const old = buildStoredMarketHeadline(snapshot, readAt);
  const fresh = buildStoredMarketHeadline({...snapshot,receivedAt:clock},clock);
  for (const fail of [false,true]) {
    const read = createHeadlineReader(() => clock);
    let count = 0;
    const run = () => readSharedProjection(async () => {
      count++;
      if (fail) throw new Error("offline");
      return fresh;
    }, async task => { void task().catch(() => undefined); return old; }, () => clock);
    const group = Promise.all(Array.from({length:6}, () => read("shared",run)));
    if (fail) await assert.rejects(group,/unavailable/);
    else assert.ok((await group).every(r=>r.receivedAt===clock && !r.retained));
    assert.equal(count,1);
  }
});

test("HTTP 200 missing projection cannot replace a recorded public headline", async () => {
  const environment = {url:"https://db.example.test",anon:"test"};
  for(const payload of [{},{receivedAt},{...snapshot,receivedAt:null},{...snapshot,receivedAt:Date.now()+1_800_000}]){
    await assert.rejects(readStoredHeadlines({environment,read:async()=>Response.json([payload])}),/unavailable/);
  }
  const empty = await readStoredHeadlines({environment,read:async()=>Response.json([{...snapshot,indices:null,currency:[],gold:[]}])});
  assert.ok(empty.metrics.every(r=>r.value===null));
});
