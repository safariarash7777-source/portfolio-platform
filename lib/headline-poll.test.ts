import test from "node:test";
import assert from "node:assert/strict";
import { encodeRibbon, pollHeadline, readRibbon, reconcileHeadline } from "./headline-poll";
import { buildStoredMarketHeadline } from "./stored-headlines";

const now = Date.parse("2026-12-14T08:31:26Z");
const base = buildStoredMarketHeadline({
  receivedAt: now, indices: { total: 10104553.4, equalWeight: 3134882.82, date: "1405-09-23", time: "12:01:00" },
  currency: [{ id: "USD", price: 287650, unit: "toman", sourceDate: "1405/09/23", sourceTime: "12:00" }],
  gold: [{ id: "IR_GOLD_18K", price: 25082600, unit: "toman", sourceDate: "1405/09/23", sourceTime: "12:00" }],
}, now);
const html = '<section data-market-pulse-v1="' + encodeRibbon(base) + '"></section>';
const signal = new AbortController().signal;

test("503 uses one same-origin passive stored read with original prices, units and clocks", async () => {
  const paths: string[] = [];
  const result = await pollHeadline(signal, async (path, init) => {
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.redirect, "error");
    paths.push(String(path));
    return paths.length === 1 ? new Response("", { status: 503 }) : new Response(html, { headers: { "content-type": "text/html; charset=UTF-8" } });
  });
  assert.deepEqual(paths, ["/api/market/headline", "/market?view=headlines"]);
  assert.deepEqual(result, base);
  assert.ok(result.metrics.every(item => item.state === "ready"));
});

test("successful primary, authorization, rate controls and abort never start a second request", async () => {
  for (const status of [200, 401, 403, 429, 503]) {
    let calls = 0;
    const run = pollHeadline(signal, async () => {
      calls++;
      return Response.json(base, { status, headers: status === 503 ? { "retry-after": "70" } : undefined });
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

test("partial regression keeps only the affected item as historical and lets the others advance", () => {
  const next = structuredClone(base);
  next.readAt += 60000;
  next.receivedAt = next.readAt;
  next.metrics[2].sourceAt = now - 900000;
  next.metrics[2].value = 1;
  next.metrics[3].value = 25090000;
  const result = reconcileHeadline(base, next);
  assert.deepEqual(result.metrics[2], { ...base.metrics[2], state: "stale" });
  assert.deepEqual(result.metrics[3], next.metrics[3]);
  assert.ok(reconcileHeadline(next, base).metrics.every(row => row.state === "stale"));
  next.readAt += 1800000;
  next.metrics[2].value = null;
  next.metrics[2].state = "unavailable";
  assert.equal(reconcileHeadline(base, next).metrics[2].value, null);
});
