import test from "node:test";
import assert from "node:assert/strict";
import { buildStoredMarketHeadline } from "./stored-headlines";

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

import { createHeadlineReader } from "./headline-cache";
import { type Reserve, withHeadlineReserve } from "./headline-reserve";

const live = () => Promise.resolve(buildStoredMarketHeadline(snapshot, readAt));
const offline = async () => { throw new Error("offline"); };

test("a cold instance only recovers a known public binding and does not advance source clocks", async () => {
  const values = new Map<string, Awaited<ReturnType<typeof live>>>();
  const cache: Reserve = async (id, x) => {
    if (x) values.set(id, JSON.parse(JSON.stringify(x)));
    return values.get(id) ?? null;
  };
  const initial = await createHeadlineReader(() => readAt, cache)("one", live);
  let t = readAt + 3 * 3600000;
  const cold = createHeadlineReader(() => t, cache);
  const old = await cold("one", offline);
  assert.equal(old.refreshFailed, true);
  assert.equal(old.readAt, t);
  assert.equal(old.cacheAgeMs, t - readAt);
  assert.deepEqual(old.metrics, initial.metrics.map(r => ({ ...r, state: "stale" })));
  assert.equal(old.receivedAt, initial.receivedAt);
  t += 5001;
  const resumed = await cold("one", async () => ({ ...await live(), receivedAt: t, readAt: t }));
  assert.equal(resumed.refreshFailed, false);
  assert.equal(resumed.receivedAt, t);
  await assert.rejects(cold("two", offline));
  t += 8 * 86400000;
  await assert.rejects(createHeadlineReader(() => t, cache)("one", offline));
});

test("on read failure a malformed, partial, future or wrong-unit reserve cannot feed the cards", async () => {
  for (const kind of ["date", "unit", "future", "zero", "receipt", "partial", "duplicate"]) {
    const bad = await live();
    const row = bad.metrics[3];
    if (kind === "date") row.sourceDate = "1404/09/10";
    if (kind === "unit") row.unit = "index";
    if (kind === "future") bad.readAt += 121000;
    if (kind === "zero") row.value = 0;
    if (kind === "receipt") row.receivedAt = null;
    if (kind === "partial") bad.metrics.pop();
    if (kind === "duplicate") row.key = "usd";
    await assert.rejects(withHeadlineReserve("one", offline, async () => bad, () => readAt), kind);
  }
});

test("a dead cache cannot block good live data", async () => {
  const result = await withHeadlineReserve("one", live, () => new Promise(() => {}), () => readAt, 8);
  assert.deepEqual(result, await live());
});

test("failure of one family preserves only that old metric without writing a broken batch", async () => {
  const fresh = await live();
  fresh.metrics[2].value = 297200;
  fresh.metrics[3].value = null;
  fresh.metrics[3].state = "unavailable";
  let wrote = false;
  const result = await withHeadlineReserve("one", async () => fresh, async (_, seed) => {
    wrote = !!seed;
    return live();
  }, () => readAt);
  assert.equal(wrote, false);
  assert.equal(result.metrics[2].value, 297200);
  assert.equal(result.metrics[2].state, "ready");
  assert.equal(result.metrics[3].value, gold18.price);
  assert.equal(result.metrics[3].state, "stale");
});

test("invalid 200 or older batch cannot replace the local last good value", async () => {
  let now = readAt;
  const get = createHeadlineReader(() => now);
  const item = await get("one", live);
  now += 31000;
  const bad = await get("one", async () => buildStoredMarketHeadline({}, now));
  assert.equal(bad.refreshFailed, true);
  now += 6100;
  const regression = await get("one", async () => ({ ...await live(), receivedAt: receivedAt - 1000, readAt: now }));
  assert.equal(regression.refreshFailed, true);
  assert.equal(regression.receivedAt, item.receivedAt);
  assert.ok(regression.metrics.every(r => r.state === "stale"));
});
