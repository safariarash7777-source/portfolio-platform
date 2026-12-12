const assert = require("node:assert/strict");
const { mkdir } = require("node:fs/promises");
const { join } = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const keys = ["index-total", "index-equal", "usd", "gold18"];
const states = ["ready", "stale", "unknown-time", "unavailable"];
const origin = new URL(process.argv[2] ?? "https://arashsafari.org").origin;
const mode = process.argv[3] ?? "probe";
assert.ok(["probe", "monitor", "render", "accept", "cycle"].includes(mode), "use probe, monitor, render, accept, or cycle");
const endpoint = origin + "/api/market/headline";

function report(stage, details) {
  console.log(JSON.stringify({ stage, observedAt: new Date().toISOString(), ...details }));
}

function validate(payload, allowAbsence = false) {
  assert.ok(Number.isFinite(payload.readAt), "reader timestamp missing");
  assert.ok(Number.isFinite(payload.receivedAt), "stored snapshot timestamp missing");
  const rows = new Map(payload.metrics.map((metric) => [metric.key, metric]));
  return keys.map((key) => {
    const row = rows.get(key);
    assert.ok(row, "missing " + key);
    assert.ok(states.includes(row.state), "invalid state for " + key);
    assert.equal(row.unit, key.startsWith("index-") ? "index" : "toman");
    if (allowAbsence && row.value === null) {
      assert.equal(row.state, "unavailable", "absence state for " + key);
      assert.equal(row.sourceAt, null, "absence source clock for " + key);
      assert.ok(row.absentReason?.trim(), "unexplained absence for " + key);
      return row;
    }
    assert.ok(Number.isFinite(row.value) && row.value > 0, "missing value for " + key);
    if (allowAbsence && row.sourceAt === null) {
      assert.ok(["unknown-time", "stale"].includes(row.state), "unknown timestamp marked current for " + key);
      return row;
    }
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
  const metrics = validate(payload, mode === "monitor");
  report(stage, { endpoint, elapsedMs: Date.now() - started, edge: response.headers.get("x-vercel-id"), readAt: payload.readAt, receivedAt: payload.receivedAt, cacheAgeMs: payload.cacheAgeMs, refreshFailed: payload.refreshFailed, metrics });
  if (mode === "monitor") {
    const renderStarted = Date.now();
    const page = await fetch(origin + "/market?view=headlines", { signal: AbortSignal.timeout(20000), headers: { accept: "text/html" } });
    assert.equal(page.status, 200);
    const html = await page.text();
    const formatter = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
    for (const metric of metrics) {
      const card = html.match(new RegExp('<article[^>]*data-headline-key="' + metric.key + '"[^>]*>[\\s\\S]*?<\\/article>'))?.[0];
      assert.ok(card, "missing rendered card " + metric.key);
      const displayed = card.match(/data-value="([^"]+)"/)?.[1];
      if (displayed === undefined) {
        assert.ok(metric.value === null && card.includes("مقدار معتبر در منبع موجود نیست"), "unexplained empty DOM " + metric.key);
        continue;
      }
      const source = card.match(/data-source-at="(\d+)"/)?.[1];
      assert.ok(Number.isFinite(Number(displayed)) && card.includes(formatter.format(Number(displayed))), "missing formatted number " + metric.key);
      if (source) {
        const iso = card.match(/<time[^>]+dateTime="([^"]+)"/i)?.[1];
        assert.equal(Date.parse(iso), Number(source), "rendered time " + metric.key);
        if (metric.sourceAt != null) assert.ok(Number(source) >= metric.sourceAt, "render is older than API " + metric.key);
        if (metric.sourceAt === Number(source)) assert.equal(Number(displayed), metric.value, "same record discrepancy " + metric.key);
      } else {
        assert.equal(metric.sourceAt, null, "render lost known time " + metric.key);
        assert.ok(card.includes("زمان منبع نامشخص است"), "missing time explanation " + metric.key);
      }
    }
    assert.equal(payload.refreshFailed, false, "refresh failed despite a cached response");
    assert.ok(Number.isFinite(payload.cacheAgeMs) && payload.cacheAgeMs >= 0 && payload.cacheAgeMs <= 30000, "expired or unobservable cache");
    report("stored-api-and-render", { rows: metrics.length, renderElapsedMs: Date.now() - renderStarted });
  }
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
        valueDirection: getComputedStyle(value.querySelector("bdi") ?? value).direction,
        withinViewport: wrapper.left >= -1 && wrapper.right <= innerWidth + 1,
      };
    });
    assert.equal(Number(details.value), metric.value, metric.key + " rendered number");
    assert.equal(Number(details.sourceAt), metric.sourceAt, metric.key + " rendered source clock");
    assert.equal(Date.parse(details.time), metric.sourceAt, metric.key + " time element");
    assert.equal(details.direction, "rtl", metric.key + " card direction");
    assert.equal(details.valueDirection, "ltr", metric.key + " numeric direction");
    assert.ok(details.withinViewport, metric.key + " outside viewport");
    cards.push({ key: metric.key, ...details });
  }
  const firstVisibleMs = await page.evaluate(() => window.marketHeadlineFirstVisible);
  const output = process.env.MARKET_SCREENSHOT_DIR;
  let screenshot;
  if (output) {
    await mkdir(output, { recursive: true });
    screenshot = join(output, stage + "-" + page.viewportSize().width + ".png");
    await page.getByRole("region", { name: "سنجه‌های اصلی بازار" }).first().screenshot({ path: screenshot, timeout: 10000 });
  }
  report(stage, { viewport: page.viewportSize(), elapsedMs: Date.now() - started, firstVisibleMs, screenshot, readAt: payload.readAt, receivedAt: payload.receivedAt, cards });
}

async function accept() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined, timeout: 15000 });
  try {
    await Promise.all([{ width: 1440, height: 900 }, { width: 390, height: 844 }].map(async (viewport) => {
      const page = await browser.newPage({ viewport, locale: "fa-IR" });
      await page.addInitScript(() => {
        window.marketHeadlineFirstVisible = {};
        window.marketHeadlineResponses = [];
        const originalFetch = window.fetch;
        window.fetch = async (...args) => {
          const response = await originalFetch.apply(window, args);
          if (new URL(response.url).pathname === "/api/market/headline" && response.ok) {
            response.clone().json().then((payload) => window.marketHeadlineResponses.push(payload)).catch(() => undefined);
          }
          return response;
        };
        const observe = () => {
          for (const card of document.querySelectorAll("[data-headline-key]")) {
            const key = card.getAttribute("data-headline-key");
            const value = card.querySelector("[data-value]");
            if (value?.getClientRects().length && window.marketHeadlineFirstVisible[key] === undefined) {
              window.marketHeadlineFirstVisible[key] = Math.round(performance.now());
            }
          }
        };
        new MutationObserver(observe).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-value"] });
      });
      async function browserPayload(afterReadAt = 0) {
        await page.waitForFunction((after) => window.marketHeadlineResponses?.some((payload) => payload.readAt > after), afterReadAt, { timeout: 10000 });
        return page.evaluate((after) => window.marketHeadlineResponses.find((payload) => payload.readAt > after), afterReadAt);
      }
      const readAfter = async (navigate, stage) => {
        const started = Date.now();
        const response = page.waitForResponse(requestMatches, { timeout: 25000 });
        const [navigation, api] = await Promise.all([navigate(), response]);
        assert.equal(navigation.status(), 200);
        assert.equal(api.status(), 200);
        const payload = await browserPayload();
        await verifyCards(page, payload, stage, started);
        return payload;
      };
      await readAfter(() => page.goto(origin + "/market", { waitUntil: "domcontentloaded" }), "fresh-navigation");
      const reloaded = await readAfter(() => page.reload({ waitUntil: "domcontentloaded" }), "reload");
      const pollStarted = Date.now();
      const polled = await page.waitForResponse(requestMatches, { timeout: 85000 });
      assert.equal(polled.status(), 200);
      const payload = await browserPayload(reloaded.readAt);
      await verifyCards(page, payload, "client-poll", pollStarted);
      assert.ok(payload.readAt > reloaded.readAt, "client poll clock did not advance");
      assert.ok(payload.receivedAt >= reloaded.receivedAt, "stored clock went backwards");
    }));
  } finally {
    await browser.close();
  }
}

async function main() {
  if (mode === "render") return await accept();
  const initial = await probe("probe");
  if (mode === "probe" || mode === "monitor") return;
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
