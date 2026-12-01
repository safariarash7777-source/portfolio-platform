const assert = require("node:assert/strict");
const { setTimeout: sleep } = require("node:timers/promises");

const keys = ["index-total", "index-equal", "usd", "gold18"];
const states = ["ready", "stale", "unknown-time", "unavailable"];
const origin = new URL(process.argv[2] ?? "https://arashsafari.org").origin;
const mode = process.argv[3] ?? "probe";
assert.ok(["probe", "accept", "cycle"].includes(mode), "use probe, accept, or cycle");
const endpoint = origin + "/api/market/headline";

function report(stage, details) {
  console.log(JSON.stringify({ stage, observedAt: new Date().toISOString(), ...details }));
}

function validate(payload) {
  assert.ok(Number.isFinite(payload.readAt), "reader timestamp missing");
  assert.ok(Number.isFinite(payload.receivedAt), "stored snapshot timestamp missing");
  const rows = new Map(payload.metrics.map((metric) => [metric.key, metric]));
  return keys.map((key) => {
    const row = rows.get(key);
    assert.ok(row, "missing " + key);
    assert.ok(states.includes(row.state), "invalid state for " + key);
    assert.equal(row.unit, key.startsWith("index-") ? "index" : "toman");
    assert.ok(Number.isFinite(row.value) && row.value > 0, "missing value for " + key);
    assert.ok(Number.isFinite(row.sourceAt), "missing source timestamp for " + key);
    assert.ok(row.sourceAt <= payload.readAt, "future source timestamp for " + key);
    return row;
  });
}

async function probe(stage) {
  const started = Date.now();
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(12000), headers: { "cache-control": "no-cache" } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/i);
  const payload = await response.json();
  const metrics = validate(payload);
  report(stage, { endpoint, elapsedMs: Date.now() - started, edge: response.headers.get("x-vercel-id"), readAt: payload.readAt, receivedAt: payload.receivedAt, metrics });
  return payload;
}

function requestMatches(response) {
  return new URL(response.url()).pathname === "/api/market/headline";
}

async function verifyCards(page, payload, stage, started) {
  const cards = [];
  for (const metric of validate(payload)) {
    const card = page.locator('[data-headline-key="' + metric.key + '"]');
    await card.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForFunction(({ key, value, sourceAt }) => {
      const element = document.querySelector('[data-headline-key="' + key + '"]');
      const valueElement = element?.querySelector("[data-value]") ?? element;
      return valueElement?.getAttribute("data-value") === String(value) && element?.getAttribute("data-source-at") === String(sourceAt);
    }, metric, { timeout: 10000 });
    const details = await card.evaluate((element) => {
      const value = element.querySelector("[data-value]") ?? element;
      const wrapper = element.getBoundingClientRect();
      return {
        value: value.getAttribute("data-value"),
        sourceAt: element.getAttribute("data-source-at"),
        time: element.querySelector("time[datetime]")?.dateTime,
        display: value.innerText.trim(),
        direction: getComputedStyle(element).direction,
        valueDirection: getComputedStyle(value).direction,
        withinViewport: wrapper.left >= -1 && wrapper.right <= innerWidth + 1,
      };
    });
    assert.equal(Number(details.value), metric.value, metric.key + " rendered number");
    assert.equal(Number(details.sourceAt), metric.sourceAt, metric.key + " rendered source clock");
    assert.equal(Date.parse(details.time), metric.sourceAt, metric.key + " time element");
    assert.equal(details.direction, "rtl", metric.key + " card direction");
    assert.ok(details.withinViewport, metric.key + " outside viewport");
    cards.push({ key: metric.key, ...details });
  }
  report(stage, { viewport: page.viewportSize(), elapsedMs: Date.now() - started, readAt: payload.readAt, receivedAt: payload.receivedAt, cards });
}

async function accept() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined });
  try {
    await Promise.all([{ width: 1440, height: 900 }, { width: 390, height: 844 }].map(async (viewport) => {
      const page = await browser.newPage({ viewport, locale: "fa-IR" });
      const readAfter = async (navigate, stage) => {
        const started = Date.now();
        const response = page.waitForResponse(requestMatches, { timeout: 25000 });
        const navigation = await navigate();
        assert.equal(navigation.status(), 200);
        const api = await response;
        assert.equal(api.status(), 200);
        const payload = await api.json();
        await verifyCards(page, payload, stage, started);
        return payload;
      };
      await readAfter(() => page.goto(origin + "/market", { waitUntil: "domcontentloaded" }), "fresh-navigation");
      const reloaded = await readAfter(() => page.reload({ waitUntil: "domcontentloaded" }), "reload");
      const pollStarted = Date.now();
      const polled = await page.waitForResponse(requestMatches, { timeout: 85000 });
      assert.equal(polled.status(), 200);
      const payload = await polled.json();
      await verifyCards(page, payload, "client-poll", pollStarted);
      assert.ok(payload.readAt > reloaded.readAt, "client poll clock did not advance");
      assert.ok(payload.receivedAt >= reloaded.receivedAt, "stored clock went backwards");
    }));
  } finally {
    await browser.close();
  }
}

async function main() {
  const initial = await probe("probe");
  if (mode === "probe") return;
  if (mode === "accept") await accept();
  const timeoutMs = Number(process.env.MARKET_CYCLE_TIMEOUT_MS ?? 420000);
  const expires = Date.now() + timeoutMs;
  while (Date.now() < expires) {
    await sleep(Math.min(60000, expires - Date.now()));
    const next = await probe("stored-cycle-check");
    assert.ok(next.receivedAt >= initial.receivedAt, "stored clock went backwards");
    if (next.receivedAt > initial.receivedAt) {
      report("stored-cycle-observed", { before: initial.receivedAt, after: next.receivedAt });
      return;
    }
  }
  throw new Error("No advancing production stored receipt was observed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
