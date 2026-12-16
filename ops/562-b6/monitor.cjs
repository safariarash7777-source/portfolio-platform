var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// monitor.ts
var monitor_exports = {};
__export(monitor_exports, {
  sample: () => sample
});
module.exports = __toCommonJS(monitor_exports);

// lib/deadline.ts
var DeadlineError = class extends Error {
  constructor() {
    super("Read deadline exceeded");
    this.name = "DeadlineError";
  }
};
async function withDeadline(load, ms, parent) {
  const controller = new AbortController();
  let timer;
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => {
      controller.abort();
      reject(new DeadlineError());
    };
    timer = setTimeout(abort, ms);
    if (parent?.aborted) abort();
    else parent?.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new DeadlineError();
      return load(controller.signal);
    }), stopped]);
  } finally {
    clearTimeout(timer);
    if (abort) parent?.removeEventListener("abort", abort);
  }
}

// lib/headline-poll.ts
var keys = ["index-total", "index-equal", "usd", "gold18"];
var maxAge = 30 * 6e4;
var positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
var clock = (v) => positive(v) && Number.isSafeInteger(v) && Number.isFinite(new Date(v).getTime());
function validate(input) {
  const snapshot = input;
  if (!snapshot || !clock(snapshot.readAt) || !clock(snapshot.receivedAt) || !Array.isArray(snapshot.metrics) || snapshot.metrics.length !== keys.length) throw Error("Incomplete market reading");
  const validClock = (n) => clock(n) && n <= snapshot.readAt + 12e4;
  if (!validClock(snapshot.receivedAt)) throw Error("Invalid market receipt");
  for (const [i, key] of keys.entries()) {
    const row = snapshot.metrics.find((x) => x?.key === key);
    if (!row || row.unit !== (i < 2 ? "index" : "toman") || !["ready", "unknown-time", "unavailable", "stale"].includes(row.state) || (row.state === "unavailable" ? row.value !== null : !positive(row.value)) || row.sourceTime !== null && typeof row.sourceTime !== "string" || row.sourceAt !== null && !validClock(row.sourceAt) || row.receivedAt !== null && !validClock(row.receivedAt) || row.state === "ready" && (!row.sourceAt || !row.receivedAt || snapshot.readAt - Math.min(row.sourceAt, row.receivedAt) >= maxAge)) throw Error("Invalid market metric");
  }
  if (!snapshot.metrics.some((x) => positive(x.value))) throw Error("Market reading has no values");
  return snapshot;
}
// Diagnostic only. Do not feed legacy markup into freshness, cache, or reconciliation.
function legacyEvidence(html, observedAt) {
  if (html.length > 256000 || /data-market-pulse/i.test(html)) return null;
  const content = html.replace(/<!--[\s\S]*?-->|<(script|style|textarea|title|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  if (/<(?:script|style|textarea|title|noscript|template)\b|<!--/i.test(content)) return null;
  if ((content.match(/<section\b/gi) || []).length !== 1 || (content.match(/data-headline-key/gi) || []).length !== 4) return null;
  const section = /<section aria-label="سنجه‌های اصلی بازار" dir="rtl" class="my-4 grid grid-cols-2 gap-2 lg:grid-cols-4">([^]*?)<\/section>/.exec(content);
  if (!section || !html.includes(section[0])) return null;
  const labels = ["شاخص کل", "شاخص هم‌وزن", "دلار آزاد", "طلای ۱۸ عیار"];
  const price = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
  const stamp = seconds => new Intl.DateTimeFormat("fa-IR", {
    timeZone:"Asia/Tehran", year:"numeric", month:"2-digit", day:"2-digit",
    hour:"2-digit", minute:"2-digit", second:seconds ? "2-digit" : undefined, hourCycle:"h23"
  });
  const times = [stamp(false),stamp(true)], metrics = [];
  let body = section[1];
  for (const [i,key] of keys.entries()) {
    const m = /^<article data-headline-key="([a-z-]+[0-9]*)" data-source-at="(\d{13})" class="min-w-0 rounded-xl border p-3" style="background:var\(--surface\);border-color:var\(--line\)"><h2 class="text-sm">([^<]+)<\/h2><p class="my-1 font-bold tabular-nums" data-value="([0-9]{1,16}(?:\.[0-9]{1,15})?)"><bdi dir="ltr">([^<]+)<\/bdi>( تومان)?<\/p><p class="text-xs leading-5">(آخرین نرخ منبع|آخرین مقدار معتبر)<\/p><time class="text-xs" dateTime="([^"]+)">([^<]+)<\/time><\/article>/.exec(body);
    if (!m || m[1] !== key || m[3] !== labels[i] || !!m[6] !== (i >= 2)) return null;
    const value = Number(m[4]), sourceAt = Number(m[2]);
    if (!positive(value) || value > Number.MAX_SAFE_INTEGER || String(value) !== m[4] || price.format(value) !== m[5]) return null;
    if (!clock(sourceAt) || sourceAt > observedAt + 120000 || new Date(sourceAt).toISOString() !== m[8] || !times.some(t => t.format(sourceAt) === m[9])) return null;
    metrics.push({key,label:labels[i],value,unit:i < 2 ? "index" : "toman",sourceAt,receivedAt:null,fresh:false});
    body = body.slice(m[0].length);
  }
  return body ? null : {kind:"legacy-display-only",readAt:null,receivedAt:null,metrics};
}
function readRibbon(html) {
  const matches = html.matchAll(/\sdata-market-pulse-v1="([^"]{1,24576})"/g);
  const marker = matches.next().value?.[1];
  if (!marker || !matches.next().done) throw Error("Missing or ambiguous public ribbon");
  return validate(JSON.parse(decodeURIComponent(marker)));
}
async function pollHeadline(signal, read = fetch, inspect) {
  const get = (path, type, child) => read(path, {
    signal: child,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    headers: { Accept: type }
  });
  const primary = await withDeadline(async (child) => {
    const res = await get("/api/market/headline", "application/json", child);
    if (res.headers.has("retry-after")) throw Error("Headline retry deferred");
    if ([502, 503, 504].includes(res.status)) return null;
    if (!res.ok) throw Error("Headline request failed");
    return validate(await res.json());
  }, 6500, signal).catch((error) => {
    if (error instanceof DeadlineError && !signal.aborted) return null;
    throw error;
  });
  signal.throwIfAborted();
  if (primary) return primary;
  return withDeadline(async (child) => {
    const res = await get("/market?view=headlines", "text/html", child);
    if (res.headers.has("retry-after")) throw Error("Headline retry deferred");
    if (!res.ok || !/^text\/html(?:;|$)/i.test(res.headers.get("content-type") ?? "")) throw Error("Passive read failed");
    const html = await res.text();
    if (html.length > 256e3) throw Error("Unexpected passive response size");
    if (inspect && !child.aborted && !res.headers.has("retry-after")) inspect(html);
    return readRibbon(html);
  }, 6500, signal);
}
function reconcileHeadline(previous, next) {
  if (!previous) return next;
  if ((previous.receivedAt ?? 0) > (next.receivedAt ?? 0) || previous.readAt > next.readAt) {
    return { ...previous, metrics: previous.metrics.map((row) => row.state === "ready" ? { ...row, state: "stale" } : row) };
  }
  return { ...next, metrics: next.metrics.map((row) => {
    const old = previous.metrics.find((item) => item.key === row.key);
    if (!old || old.value === null || old.sourceAt === null || old.receivedAt === null) return row;
    const regression = row.value === null || (row.sourceAt ?? 0) < old.sourceAt || (row.receivedAt ?? 0) < old.receivedAt;
    if (!regression) return row;
    if (next.readAt - old.receivedAt >= maxAge) {
      return { ...row, state: row.value === null ? "unavailable" : "stale" };
    }
    return { ...old, state: "stale" };
  }) };
}
function headlineExpiresAt(row) {
  return Math.min(row.sourceAt ?? 0, row.receivedAt ?? 0) + maxAge;
}

// monitor.ts
async function sample(read, previous = null) {
  const started = Date.now();
  const calls = [];
  let displayEvidence = null, failure = null;
  const snapshot = await pollHeadline(new AbortController().signal, async (path, options) => {
    if (path !== "/api/market/headline" && path !== "/market?view=headlines") throw Error("Unexpected route");
    const start = Date.now();
    const meta = { path, start, headersMs:null, bodyMs:null, bytes:null, transport:null, status: null, id: null, ms: 0, timeout: false };
    calls.push(meta);
    const finish = () => {
      meta.ms = Date.now() - start;
      meta.timeout = !!options?.signal?.aborted;
    };
    options?.signal?.addEventListener("abort", finish, { once: true });
    try {
      const response = await read(path, options);
      if (!options?.signal?.aborted) {
        meta.headersMs = Date.now()-start;
        meta.status = response.status;
        const id = response.headers.get("x-vercel-id");
        if (id && /^[a-z0-9:-]{1,120}$/i.test(id)) meta.id = id;
      }
      // Measure completion separately from header latency. Do not retain response bodies.
      const consume = async (json) => {
        const text = await response.text();
        if (!options.signal.aborted) {
          meta.bodyMs=Date.now()-start;
          meta.bytes=Buffer.byteLength(text);
        }
        return json ? JSON.parse(text) : text;
      };
      return {headers:response.headers,status:response.status,ok:response.ok,json:()=>consume(true),text:()=>consume(false)};
    } catch (e) {
      const code=e?.cause?.code;
      if (!options.signal.aborted) meta.transport=['ENOTFOUND','ECONNRESET','EAI_AGAIN','ECONNREFUSED','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','EACCES','ENETUNREACH','EHOSTUNREACH','UND_ERR_SOCKET'].includes(code)?code:'unclassified';
      throw e;
    } finally {
      if (!meta.timeout) finish();
    }
  }, html => { displayEvidence = legacyEvidence(html, Date.now()); }).catch(error => {
    const c=calls.at(-1);
    failure = error instanceof DeadlineError ? (c?.status==null?"deadline-headers":"deadline-body")
      : displayEvidence ? "legacy-no-receipt"
      : c?.status==null ? "transport-before-headers"
      : error?.message==="Headline retry deferred" ? "retry-deferred"
      : c.status!==200 ? "http-error"
      : error?.message==="Passive read failed" ? "unexpected-html-type"
      : c.bodyMs==null ? "body-read-failed"
      : error instanceof SyntaxError ? "invalid-json"
      : error?.message==="Missing or ambiguous public ribbon" ? "missing-or-ambiguous-marker"
      : "validation-failed";
    return null;
  });
  const completed = Date.now();
  const result = snapshot ? reconcileHeadline(previous, snapshot) : previous;
  const rows = ["index-total", "index-equal", "usd", "gold18"].map((key) => {
    const row = result?.metrics.find((r) => r.key === key);
    const fresh = !!(snapshot && row && row.state === "ready" && completed < headlineExpiresAt(row) && row.sourceAt && row.sourceAt <= completed + 12e4 && row.receivedAt && row.receivedAt <= completed + 12e4);
    return {
      key,
      value: row?.value ?? null,
      sourceAt: row?.sourceAt ?? null,
      receivedAt: row?.receivedAt ?? null,
      savedAt: null,
      browserAt: null,
      session: null,
      fresh,
      status: !snapshot ? "read-failed" : !row?.value ? "unavailable" : fresh ? "ready" : row.state === "ready" ? "expired-or-skew" : row.state
    };
  });
  return {
    started,
    tehran: new Date(started).toLocaleString("sv-SE", { timeZone: "Asia/Tehran" }),
    completed,
    ms: completed - started,
    calls,
    route: !snapshot ? "failed" : calls.length === 1 ? "primary" : "fallback",
    apiReadAt: snapshot?.readAt ?? null,
    ...(!snapshot ? {failure, displayEvidence} : {}),
    rows,
    next: result
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  sample
});
