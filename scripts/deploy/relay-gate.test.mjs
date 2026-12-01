import test from "node:test";
import assert from "node:assert/strict";
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {
  validateShaInput,
  validateResolvedSha,
  decidePublish,
  evaluateFlags,
  evaluateDebug,
  summarize,
} from "./relay-gate.mjs";

// ── SHA ─────────────────────────────────────────────────────────────────────

test("SHA: تزریقِ فرمان و ورودیِ مبهم رد می‌شوند", () => {
  for (const bad of ["", "abc", "1d7e8f1; rm -rf /", "$(whoami)", "../../etc", "z".repeat(40)]) {
    assert.equal(validateShaInput(bad).ok, false, `باید رد شود: ${bad}`);
  }
  assert.deepEqual(validateShaInput("1D7E8F1").value, "1d7e8f1");
});

test("SHA: فقط ۴۰ رقمِ کامل به‌عنوان resolve‌شده پذیرفته می‌شود", () => {
  assert.equal(validateResolvedSha("1d7e8f1").ok, false, "مخففْ resolve‌شده نیست");
  assert.equal(validateResolvedSha("1d7e8f11084dec6fd43c81fe46a49baed6fe15bf").ok, true);
});

// ── دروازهٔ انتشار ───────────────────────────────────────────────────────────

const A = "a".repeat(40); // مستقر
const B = "b".repeat(40); // جدیدتر
const OLD = "c".repeat(40); // قدیمی‌تر
const base = { event: "workflow_run", isAncestorOfMain: true, ciSuccess: true };

test("انتشار: SHAِ بیرونِ تاریخچهٔ main رد می‌شود — پیش از لمسِ توکن", () => {
  const r = decidePublish({ ...base, sha: B, baseline: A, isAncestorOfMain: false });
  assert.equal(r.action, "fail");
  assert.equal(r.code, "sha-not-in-main");
});

test("انتشار: بدونِ CIِ موفقِ همان SHA رد می‌شود، و test:relay جایگزینش نیست", () => {
  const r = decidePublish({ ...base, sha: B, baseline: A, ciSuccess: false });
  assert.equal(r.action, "fail");
  assert.equal(r.code, "no-successful-ci");
  assert.match(r.reason, /test:relay/);
});

test("انتشار: ترتیبِ دروازه‌ها — تاریخچه پیش از CI بررسی می‌شود", () => {
  const r = decidePublish({ ...base, sha: B, baseline: A, isAncestorOfMain: false, ciSuccess: false });
  assert.equal(r.code, "sha-not-in-main");
});

test("انتشار: CIِ دیرتمام‌شدهٔ کامیتِ قدیمی نسخهٔ جدیدتر را عقب نمی‌برد", () => {
  const r = decidePublish({
    ...base,
    sha: OLD,
    baseline: A,
    isAncestorOfBaseline: true,
    relayChangedSinceBaseline: true,
  });
  assert.equal(r.action, "skip");
  assert.equal(r.code, "older-than-deployed");
});

test("انتشار: بازگشتِ صریح اجازهٔ رفتن به کامیتِ قدیمی‌تر را می‌دهد — ولی CI همچنان لازم است", () => {
  const ok = decidePublish({
    ...base,
    event: "workflow_dispatch",
    sha: OLD,
    baseline: A,
    isAncestorOfBaseline: true,
    allowOlder: true,
  });
  assert.equal(ok.action, "publish");
  assert.equal(ok.code, "rollback");

  const blocked = decidePublish({
    ...base,
    event: "workflow_dispatch",
    sha: OLD,
    baseline: A,
    isAncestorOfBaseline: true,
    allowOlder: true,
    ciSuccess: false,
  });
  assert.equal(blocked.action, "fail", "بازگشت هم از دروازهٔ CI رد نمی‌شود");
});

test("انتشار: مبنا آخرین انتشارِ موفق است، نه HEAD^ — pushِ چندکامیتی جا نمی‌ماند", () => {
  // تغییرِ relay در کامیتِ ماقبلِ آخر بود: HEAD^..HEAD چیزی نمی‌دید.
  const r = decidePublish({ ...base, sha: B, baseline: A, relayChangedSinceBaseline: true });
  assert.equal(r.action, "publish");
  assert.equal(r.code, "relay-changed");

  const none = decidePublish({ ...base, sha: B, baseline: A, relayChangedSinceBaseline: false });
  assert.equal(none.action, "skip");
  assert.equal(none.code, "no-relay-change");
});

test("انتشار: بدونِ مبنا، فقط اجرای دستی منتشر می‌کند", () => {
  assert.equal(decidePublish({ ...base, sha: B, baseline: null }).code, "no-baseline");
  assert.equal(
    decidePublish({ ...base, event: "workflow_dispatch", sha: B, baseline: null }).action,
    "publish",
  );
});

test("انتشار: همان SHAِ مستقر دوباره منتشر نمی‌شود", () => {
  assert.equal(decidePublish({ ...base, sha: A, baseline: A }).code, "already-published");
});

// ── پیش‌پرواز ────────────────────────────────────────────────────────────────

const okFlags = {
  node: "v22.11.0",
  PORT: "3400",
  IR_HISTORY_SECTIONS: null,
  BRSAPI_CLIENT_ENABLED: null,
  BRSAPI_BUDGET_ENFORCE_LEGACY: "0",
  BRSAPI_KEY_SET: true,
  SUPABASE_URL_SET: true,
  SUPABASE_SERVICE_ROLE_KEY_SET: true,
  RELAY_TOKEN_SET: true,
};
const flags = (over = {}) => JSON.stringify({ ...okFlags, ...over });

test("پیش‌پرواز: وضعیتِ سالم عبور می‌کند", () => {
  const r = evaluateFlags(flags(), { phase28Applied: true });
  assert.equal(r.ok, true, r.failures.join(" | "));
  assert.deepEqual(r.flags.effectiveSections, ["gold", "currency"]);
  assert.equal(r.flags.debugReachable, true);
});

test("پیش‌پرواز: خروجیِ بدشکل رد می‌شود — «پیدا شدنِ FLAGS» کافی نیست", () => {
  for (const bad of ["", "not json", "[]", "null", '"FLAGS"', "{}"]) {
    assert.equal(evaluateFlags(bad).ok, false, `باید رد شود: ${bad}`);
  }
});

test("پیش‌پرواز: کلیدِ مفقود رد می‌شود", () => {
  const { BRSAPI_BUDGET_ENFORCE_LEGACY, ...rest } = okFlags;
  const r = evaluateFlags(JSON.stringify(rest));
  assert.equal(r.ok, false);
  assert.match(r.failures.join(" "), /BRSAPI_BUDGET_ENFORCE_LEGACY/);
});

test("پیش‌پرواز: نوعِ اشتباه رد می‌شود", () => {
  assert.equal(evaluateFlags(flags({ BRSAPI_KEY_SET: "yes" })).ok, false);
  assert.equal(evaluateFlags(flags({ node: "22" })).ok, false);
  assert.equal(evaluateFlags(flags({ PORT: 3400 })).ok, false);
});

test("پیش‌پرواز: بدونِ phase28، هر دو پرچم انتشار را رد می‌کنند", () => {
  assert.equal(evaluateFlags(flags({ BRSAPI_BUDGET_ENFORCE_LEGACY: null })).ok, false,
    "unset flag now enforces and requires the installed schema");
  assert.equal(evaluateFlags(flags({ BRSAPI_BUDGET_ENFORCE_LEGACY: null }), { phase28Applied: true }).ok, true);
  const a = evaluateFlags(flags({ BRSAPI_BUDGET_ENFORCE_LEGACY: "1" }));
  assert.equal(a.ok, false);
  assert.match(a.failures.join(" "), /بی‌شمارش/);

  const b = evaluateFlags(flags({ BRSAPI_CLIENT_ENABLED: "1" }));
  assert.equal(b.ok, false);
  assert.match(b.failures.join(" "), /brsapi_budget_lease/);

  // با phase28 اجراشده، همان مقادیر دیگر مانع نیستند.
  assert.equal(
    evaluateFlags(flags({ BRSAPI_CLIENT_ENABLED: "1", BRSAPI_BUDGET_ENFORCE_LEGACY: "1" }), {
      phase28Applied: true,
    }).ok,
    true,
  );
});

test("پیش‌پرواز: سکرتِ حیاتیِ غایب رد می‌شود", () => {
  assert.equal(evaluateFlags(flags({ BRSAPI_KEY_SET: false })).ok, false);
  assert.equal(evaluateFlags(flags({ SUPABASE_SERVICE_ROLE_KEY_SET: false })).ok, false);
});

test("پیش‌پرواز: IR_HISTORY_SECTIONS بیرونِ هدف رد می‌شود، برابرِ هدف نه", () => {
  const bad = evaluateFlags(flags({ IR_HISTORY_SECTIONS: "gold,currency,stocks" }));
  assert.equal(bad.ok, false);
  assert.match(bad.failures.join(" "), /stocks/);

  assert.equal(evaluateFlags(flags({ IR_HISTORY_SECTIONS: "gold, currency" })).ok, true);
  assert.equal(evaluateFlags(flags({ IR_HISTORY_SECTIONS: "gold" })).ok, true, "زیرمجموعه مانع نیست");
});

test("پیش‌پرواز: نبودِ RELAY_TOKEN انتشار را رد نمی‌کند ولی پذیرش را غیرِممکن اعلام می‌کند", () => {
  const r = evaluateFlags(flags({ RELAY_TOKEN_SET: false }));
  assert.equal(r.ok, true);
  assert.equal(r.flags.debugReachable, false);
});

// ── پذیرش ───────────────────────────────────────────────────────────────────

const okDebug = {
  historySections: { written: ["gold", "currency"], missing: [] },
  brsapiLegacy: { enforced: false },
  brsapiClient: { enabled: false },
};
const dbg = (over = {}) => JSON.stringify({ ...okDebug, ...over });
test('rate release requires the complete observed local contract; missing, old and forged-ready values fail closed', () => {
  const t = { enabled: true, scope: 'process', spacingMs: 300, sent: 2, minStartGapMs: 300,
    rollingWindowMs: 300000, rollingLimit: 300, ipWindowMs: 1000, ipLimit: 20,
    policy: 'conservative_unverified_plan', windowScope: 'process_lifetime', priorProcessWindow: 'unknown',
    coldStartPolicy: 'full_window_defer', globalEnforced: false, clockValid: true };
  const check = value => evaluateDebug(dbg({ brsapiTransport: value }), { requireTransportPolicy: true }).ok;
  assert.equal(check(t), true); assert.equal(check(undefined), false);
  for (const field of Object.keys(t)) { const missing = { ...t }; delete missing[field]; assert.equal(check(missing), false, field); }
  for (const delta of [{ spacingMs: 100 }, { sent: 1 }, { clockValid: false }, { globalEnforced: true }, { rollingLimit: 2000 }, { enabled: 1 }, { scope: 'global' }, { minStartGapMs: 299 }])
    assert.equal(check({ ...t, ...delta }), false);
  assert.equal(evaluateDebug(dbg()).ok, true, 'historical read diagnostics keep their previous scoped contract');
});

test("پذیرش: پاسخِ سالم قبول می‌شود", () => {
  const r = evaluateDebug(dbg());
  assert.equal(r.ok, true, r.failures.join(" | "));
});

test("پذیرش: {} رد می‌شود", () => {
  const r = evaluateDebug("{}");
  assert.equal(r.ok, false);
  assert.match(r.failures.join(" "), /خالی/);
});

test("پذیرش: نبودِ historySections یعنی نسخهٔ قدیمی — رد", () => {
  const { historySections, ...rest } = okDebug;
  const r = evaluateDebug(JSON.stringify(rest));
  assert.equal(r.ok, false);
  assert.match(r.failures.join(" "), /کدِ هدف نیست/);
});

test("پذیرش: written نامطلوب رد می‌شود", () => {
  for (const w of [["gold", "currency", "stocks"], ["gold"], []]) {
    const r = evaluateDebug(dbg({ historySections: { written: w, missing: [] } }));
    assert.equal(r.ok, false, `باید رد شود: ${JSON.stringify(w)}`);
  }
  // ترتیب نباید مهم باشد.
  assert.equal(evaluateDebug(dbg({ historySections: { written: ["currency", "gold"], missing: [] } })).ok, true);
});

test("پذیرش: missing ناخالی رد می‌شود", () => {
  assert.equal(evaluateDebug(dbg({ historySections: { written: ["gold", "currency"], missing: ["funds"] } })).ok, false);
});

test("پذیرش: فیلدِ مفقود یا نوعِ اشتباه رد می‌شود", () => {
  const { brsapiLegacy, ...rest } = okDebug;
  assert.equal(evaluateDebug(JSON.stringify(rest)).ok, false);
  assert.equal(evaluateDebug(dbg({ brsapiLegacy: { enforced: "false" } })).ok, false);
  assert.equal(evaluateDebug(dbg({ brsapiClient: {} })).ok, false);
});

test("پذیرش: enforced=true رد می‌شود", () => {
  assert.equal(evaluateDebug(dbg({ brsapiLegacy: { enforced: true } })).ok, false);
});

test("پذیرش: پاسخِ بدشکل رد می‌شود", () => {
  for (const bad of ["", "ok", "[]", "null"]) assert.equal(evaluateDebug(bad).ok, false);
});

// ── قراردادِ CLI ─────────────────────────────────────────────────────────────
// stdoutِ زیرفرمان‌هایی که به `$GITHUB_OUTPUT` هدایت می‌شوند باید **فقط**
// `key=value` باشد. یک خطِ `::notice::` آنجا فایلِ خروجی را خراب می‌کند.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GATE = fileURLToPath(new URL("./relay-gate.mjs", import.meta.url));
const run = (args, input) => spawnSync(process.execPath, [GATE, ...args], { input, encoding: "utf8" });
const onlyPairs = (out) =>
  out.split("\n").filter((l) => l.trim() !== "").every((l) => /^[a-z_]+=/.test(l));

test("CLI: stdoutِ هر زیرفرمانِ خروجی‌ساز فقط key=value است", () => {
  const cases = [
    [["sha", "1d7e8f1"], undefined],
    [["resolved", "1d7e8f11084dec6fd43c81fe46a49baed6fe15bf"], undefined],
    [["flags", '{"phase28Applied":false}'], flags()],
    [["decide", JSON.stringify({ ...base, sha: B, baseline: A, relayChangedSinceBaseline: true })], undefined],
    [["decide", JSON.stringify({ ...base, sha: A, baseline: A })], undefined],
  ];
  for (const [args, input] of cases) {
    const r = run(args, input);
    assert.equal(r.status, 0, `${args[0]} باید موفق باشد: ${r.stderr}`);
    assert.ok(onlyPairs(r.stdout), `${args[0]} خطِ غیرِ key=value نوشت:\n${r.stdout}`);
  }
});

test("CLI: شکستِ دروازه کدِ خروجِ ۱ می‌دهد و چیزی روی stdout نمی‌ریزد", () => {
  const bad = [
    [["decide", JSON.stringify({ ...base, sha: B, baseline: A, ciSuccess: false })], undefined],
    [["flags", "{}"], "not json"],
    [["accept", "{}"], "{}"],
    [["sha", "nope"], undefined],
  ];
  for (const [args, input] of bad) {
    const r = run(args, input);
    assert.equal(r.status, 1, `${args[0]} باید رد شود`);
    assert.ok(onlyPairs(r.stdout), `${args[0]} روی stdout نوشت:\n${r.stdout}`);
  }
});

// ── ۳) پذیرش: بدونِ phase28، کلاینتِ روشن هم رد است ──────────────────────────

test("پذیرش: brsapiClient.enabled=true بدونِ phase28 رد می‌شود", () => {
  const r = evaluateDebug(dbg({ brsapiClient: { enabled: true } }));
  assert.equal(r.ok, false);
  assert.match(r.failures.join(" "), /brsapi_budget_lease/);
});

test("پذیرش: با phase28 اجراشده، هر دو پرچمِ روشن مانع نیستند", () => {
  const r = evaluateDebug(dbg({ brsapiLegacy: { enforced: true }, brsapiClient: { enabled: true } }), {
    phase28Applied: true,
  });
  assert.equal(r.ok, true, r.failures.join(" | "));
});

test("پذیرش: بدونِ phase28، هر دو مستقل از هم رد می‌کنند", () => {
  assert.equal(evaluateDebug(dbg({ brsapiLegacy: { enforced: true } })).ok, false);
  assert.equal(evaluateDebug(dbg({ brsapiClient: { enabled: true } })).ok, false);
  const both = evaluateDebug(dbg({ brsapiLegacy: { enforced: true }, brsapiClient: { enabled: true } }));
  assert.equal(both.failures.length, 2, "هر دو باید جداگانه گزارش شوند");
});

// ── ۲) زمانِ تلاش ≠ موفقیتِ انتشار ────────────────────────────────────────────

test("گزارش: published_at موجود ولی گامِ publish شکست‌خورده «منتشر شد» نیست", () => {
  const r = summarize({
    gateAction: "publish",
    publishOutcome: "failure",
    startedAt: "2026-09-14T11:00:00Z",
    publishedAt: "2026-09-14T11:00:00Z", // باقی‌ماندهٔ یک تلاشِ ناموفق
  });
  assert.equal(r.publish.state, "failed");
  assert.match(r.publish.text, /شکست/);
  assert.equal(r.acceptance.state, "not-attempted", "پذیرشِ انتشارِ نشده معنا ندارد");
});

test("گزارش: فقط outcome موفق + زمانِ انتشار «منتشر شد» می‌سازد", () => {
  const ok = summarize({
    gateAction: "publish",
    publishOutcome: "success",
    startedAt: "2026-09-14T11:00:00Z",
    publishedAt: "2026-09-14T11:02:00Z",
    acceptance: "passed",
  });
  assert.equal(ok.publish.state, "done");
  assert.match(ok.publish.text, /11:02/);
  assert.equal(ok.acceptance.state, "passed");

  // موفق ولی بدونِ زمانِ انتشار → همچنان «منتشر شد» نیست.
  assert.equal(
    summarize({ gateAction: "publish", publishOutcome: "success", startedAt: "x" }).publish.state,
    "failed",
  );
});

test("گزارش: دروازه که رد کند، انتشار «انجام نشد» است نه شکست", () => {
  const r = summarize({ gateAction: "skip", gateCode: "no-relay-change" });
  assert.equal(r.publish.state, "not-attempted");
  assert.match(r.publish.text, /no-relay-change/);
  assert.equal(r.acceptance.state, "not-attempted");
});

test("گزارش: پذیرشِ ناموفق و در انتظار از هم جدا می‌مانند", () => {
  const base = { gateAction: "publish", publishOutcome: "success", publishedAt: "t" };
  assert.equal(summarize({ ...base, acceptance: "failed" }).acceptance.state, "failed");
  assert.equal(summarize({ ...base, acceptance: "pending" }).acceptance.state, "pending");
  assert.equal(summarize({ ...base }).acceptance.state, "pending", "پیش‌فرض موفق نیست");
  assert.equal(summarize({ ...base, acceptance: "bogus" }).acceptance.state, "pending");
});

test("گزارش: بازگشت، پذیرشِ نسخهٔ هدف را «اعمال‌نشدنی» ثبت می‌کند نه رد", () => {
  const r = summarize({ gateAction: "publish", publishOutcome: "success", publishedAt: "t", rollback: true });
  assert.equal(r.acceptance.state, "not-applicable");
});

// ── ۱) قیدِ منبعِ منطقِ دروازه در workflow ────────────────────────────────────
// این‌ها قراردادِ خودِ فایلِ workflow‌اند؛ منطقشان در YAML است، پس اینجا روی
// متنِ همان فایل ادعا می‌شود تا رگرسیونِ خاموش ممکن نباشد.

import { readFileSync } from "node:fs";
const WF = readFileSync(new URL("../../.github/workflows/deploy-relay.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");

// Exercise the actual job condition: a workflow_run can carry a successful CI
// result without authorizing a deployment. Manual dispatch still uses all of
// the existing downstream CI, ancestry, baseline and live preflight gates.
const jobCondition = WF.match(/    if: >-\n([\s\S]*?)    steps:/)?.[1].trim();
assert.ok(jobCondition, "deploy job admission condition must exist");
const evaluateCondition = new Function("github", "vars", `return (${jobCondition});`);
// This condition compares strings only. Actions string equality ignores case;
// JavaScript does not. Normalize context strings for this focused condition
// fixture, rather than treating a JavaScript evaluator as a general Actions
// expression interpreter. Repository configuration variables are strings.
function foldStrings(value) {
  if (typeof value === "string") return value.toLowerCase();
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, foldStrings(item)]));
  }
  return value;
}
const admitsJob = (github, vars) => evaluateCondition(foldStrings(github), foldStrings(vars));
const completedCI = (overrides = {}) => ({
  event_name: "workflow_run",
  event: { workflow_run: { conclusion: "success", head_branch: "main", event: "push", ...overrides } },
});

test("workflow: automatic deployment requires explicit true admission using Actions string equality", () => {
  for (const value of [undefined, "", "false", "1", "0", "yes"]) {
    assert.equal(admitsJob(completedCI(), { RELAY_AUTO_DEPLOY: value }), false);
  }
  for (const value of ["true", "TRUE", "True"]) {
    assert.equal(admitsJob(completedCI(), { RELAY_AUTO_DEPLOY: value }), true);
  }
  assert.equal(admitsJob(completedCI({ conclusion: "SUCCESS" }), { RELAY_AUTO_DEPLOY: "TRUE" }), true);
});

test("workflow: enabling automatic admission preserves CI, main and push gates", () => {
  for (const overrides of [
    { conclusion: "failure" }, { conclusion: "cancelled" },
    { head_branch: "codex/relay-auto-admission-20261011" },
    { event: "pull_request" }, { event: "workflow_dispatch" },
  ]) {
    assert.equal(admitsJob(completedCI(overrides), { RELAY_AUTO_DEPLOY: "true" }), false);
  }
});

test("workflow: manual job admission remains available without automatic opt-in", () => {
  for (const vars of [{}, { RELAY_AUTO_DEPLOY: "false" }, { RELAY_AUTO_DEPLOY: "true" }]) {
    assert.equal(admitsJob({ event_name: "workflow_dispatch" }, vars), true);
  }
});

test("workflow: checkout صریحاً به main مقید است", () => {
  assert.match(WF, /uses: actions\/checkout@v4\s*\n\s*with:\s*\n\s*ref: main\b/);
});

test("workflow: SHAِ منطقِ دروازه ثبت و گزارش می‌شود", () => {
  assert.match(WF, /gate_sha=\$\(git rev-parse HEAD\)/);
  assert.match(WF, /GATE_SHA: \$\{\{ steps\.gatesrc\.outputs\.gate_sha \}\}/);
});

test("workflow: گزارش به outcome واقعیِ گامِ publish نگاه می‌کند", () => {
  assert.match(WF, /PUBLISH_OUTCOME: \$\{\{ steps\.publish\.outcome \}\}/);
});

test("workflow: published_at پس از دستورِ deploy نوشته می‌شود، نه پیش از آن", () => {
  const deployAt = WF.indexOf("deploy \\");
  const publishedAt = WF.indexOf('echo "published_at=');
  const startedAt = WF.indexOf('echo "started_at=');
  assert.ok(startedAt > -1 && startedAt < deployAt, "started_at باید پیش از deploy باشد");
  assert.ok(publishedAt > deployAt, "published_at باید پس از deploy باشد");
});

test("workflow: پذیرش همان واقعیتِ phase28 را می‌گیرد", () => {
  assert.match(WF, /accept "\{\\"phase28Applied\\": \$\{PHASE28_APPLIED\},\\"requireTransportPolicy\\":true\}"/);
  assert.match(WF, /for i in \$\(seq 1 40\)/);
});

test("گزارش: متنِ بازگشت، بررسیِ سلامت و تازگی را کنار نمی‌گذارد", () => {
  const r = summarize({ gateAction: "publish", publishOutcome: "success", publishedAt: "t", rollback: true });
  assert.equal(r.acceptance.state, "not-applicable");
  assert.match(r.acceptance.text, /سلامت و تازگیِ داده همچنان بررسی شود/);
});

// ── کاوشِ اپِ زنده: تشخیص باید علت را بگوید، نه فقط «JSON معتبر نیست» ────────
// اجرای واقعیِ 34953490961 در ۱۲ ثانیه با یک جملهٔ بی‌اطلاع شکست خورد، چون
// خروجیِ CLI داخلِ یک متغیر گم می‌شد و کدِ خروجش با لولهٔ `tr` از بین می‌رفت.

import { PROBE_SOURCE, probeCommand, urlHostileChars, sanitiseProbeOutput, classifyProbe } from "./relay-gate.mjs";

test("کاوش: فرمان encode می‌شود، چون CLI خودش نمی‌کند", () => {
  const cmd = probeCommand();
  for (const ch of [" ", "+", "&", '"', "'", "#"]) {
    assert.ok(!cmd.includes(ch), `کاراکترِ خام «${ch}» در فرمانِ encodeشده ماند`);
  }
  assert.ok(cmd.startsWith("node%20-e%20"));
  assert.equal(decodeURIComponent(cmd), `node -e ${PROBE_SOURCE}`, "رفت‌وبرگشت باید دقیق باشد");
});

test("کاوش: منبع هیچ فاصله‌ای ندارد — سرور روی فاصله تکه می‌کند", () => {
  // شاهد: اجرای 34955059014 با exit=0 برگشت و کانتینر گفت
  //   [eval]:1 / const / SyntaxError: Unexpected end of input
  // یعنی `node -e const e=process.env;…` به argv تکه شد و اسکریپت فقط `const`
  // بود. هیچ shellی وسط نیست، پس اسکریپت باید **یک توکنِ بی‌فاصله** باشد.
  assert.deepEqual(PROBE_SOURCE.match(/\s/g), null, "هر فاصله یک argvِ تازه می‌سازد");
  assert.ok(!PROBE_SOURCE.includes("const"), "`const` بدونِ فاصله ممکن نیست — حذف شد");
  assert.match(PROBE_SOURCE, /process\.env\.PORT/, "دسترسی به env باید inline بماند");
});

test("کاوش: فرمانِ کامل دقیقاً سه توکن می‌شود، همان‌طور که سرور تکه می‌کند", () => {
  const argv = decodeURIComponent(probeCommand()).split(/\s+/);
  assert.equal(argv.length, 3, `سرور به ${argv.length} توکن تکه می‌کند: ${argv.slice(0, 4)}`);
  assert.deepEqual(argv.slice(0, 2), ["node", "-e"]);
  assert.equal(argv[2], PROBE_SOURCE, "تکهٔ سوم باید کلِ اسکریپت باشد، نه بخشی از آن");
});

test("کاوش: اسکریپت واقعاً اجرا می‌شود و JSONِ قابلِ تشخیص می‌دهد", () => {
  const r = spawnSync(process.execPath, ["-e", PROBE_SOURCE], { encoding: "utf8" });
  assert.equal(r.status, 0, `اسکریپت نباید بیفتد: ${r.stderr}`);
  const probe = classifyProbe({ exitCode: 0, raw: r.stdout });
  assert.equal(probe.ok, true, "خروجیِ خودِ اسکریپت باید از تشخیص عبور کند");
  assert.equal(evaluateFlags(probe.flagsJson).ok, false, "روی این ماشین سکرت‌ها نیستند — پس رد می‌شود");
  assert.match(JSON.parse(probe.flagsJson).node, /^v\d+\./);
});

test("کاوش: منبع نه `+` دارد نه `&` — همان چیزی که نسخهٔ اولِ کاوش را شکست", () => {
  // `+` هنگامِ decode فاصله می‌شود و `&` رشته را قطع می‌کند؛ حتی با encode هم
  // نگه‌داشتنِ این قید یعنی اگر روزی کسی بدونِ encode بسازدش، بی‌صدا نمی‌شکند.
  assert.ok(!PROBE_SOURCE.includes("+"), "نسخهٔ شکسته `\"FLAGS=\"+JSON.stringify(...)` بود");
  assert.ok(!PROBE_SOURCE.includes("&"));
  assert.ok(!PROBE_SOURCE.includes('"'));
  assert.deepEqual(urlHostileChars(), [], "بعد از حذفِ `const`، هیچ کاراکترِ خصمانه‌ای نماند");
});

test("کاوش: هیچ نامِ سکرتی مقدارش را چاپ نمی‌کند", () => {
  for (const k of ["BRSAPI_KEY", "SUPABASE_SERVICE_ROLE_KEY", "RELAY_TOKEN", "SUPABASE_URL"]) {
    assert.match(PROBE_SOURCE, new RegExp(`Boolean\\(process\\.env\\.${k}\\)`), `${k} باید بولین شود`);
  }
});

test("پاک‌سازی: توکن و شکل‌های شبیهِ سکرت حذف می‌شوند", () => {
  // توکنِ آزمایشی در زمانِ اجرا ساخته می‌شود، نه به‌صورتِ لیترال: وگرنه
  // `scan:secrets` همین فایل را — به‌درستی — به‌عنوانِ JWT علامت می‌زند. قاعدهٔ
  // اسکنر درست است و نباید سست شود؛ این تست است که نباید شبیهِ سکرت بنویسد.
  const tok = ["eyJ", "hbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".", "abcdefghij"].join("");
  const out = sanitiseProbeOutput(`wss://x/v1/exec?token=${tok}&cmd=node\nError: bad`, [tok]);
  assert.ok(!out.includes(tok), "توکن نباید در گزارش بماند");
  assert.match(out, /حذف‌شده/);
  assert.match(out, /Error: bad/, "پیامِ واقعی باید بماند");
});

test("پاک‌سازی: سکرتِ ناشناخته هم با الگو گرفته می‌شود", () => {
  const out = sanitiseProbeOutput("api-token=SuperSecretValue123 rest");
  assert.ok(!out.includes("SuperSecretValue123"));
});

test("پاک‌سازی: خروجیِ بلند بریده می‌شود", () => {
  const big = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");
  const out = sanitiseProbeOutput(big);
  assert.ok(out.split("\n").length <= 20);
  assert.match(out, /line 199/, "آخرین خط‌ها مفیدترند");
});

test("تشخیص: شکستِ اجرا از شکستِ استخراج جدا می‌شود", () => {
  const kind = (exitCode, raw) => classifyProbe({ exitCode, raw }).kind;
  assert.equal(kind(124, ""), "timeout");
  assert.equal(kind(2, " ›   Error: Response code 403 (Forbidden)"), "command-failed");
  assert.equal(kind(1, "connect ECONNREFUSED 1.2.3.4:443"), "command-failed");
  assert.equal(kind(0, ""), "no-output");
  assert.equal(kind(0, "SyntaxError: Unexpected identifier"), "no-marker");
  assert.equal(kind(0, '{"probe":1,'), "no-marker", "JSONِ خراب هم عبور نمی‌کند");
});

test("تشخیص: علتِ شکستِ اجرا نام‌گذاری می‌شود، نه اینکه یک جملهٔ کلی بگیرد", () => {
  const s = (e, r) => classifyProbe({ exitCode: e, raw: r }).summary;
  assert.match(s(2, "Response code 403 (Forbidden)"), /توکن|دسترسی/);
  assert.match(s(2, "Response code 404 (Not Found)"), /اپ پیدا نشد/);
  assert.match(s(1, "ENOTFOUND api.iran.liara.ir"), /اتصال/);
  assert.match(s(9, "weird"), /کدِ خروج 9/, "کدِ خروج باید در گزارش بیاید");
});

test("تشخیص: **هر** حالتِ شکست جلوی انتشار را می‌گیرد", () => {
  for (const [e, r] of [[124, ""], [2, "403"], [0, ""], [0, "junk"], [0, '{"probe":2}']]) {
    assert.equal(classifyProbe({ exitCode: e, raw: r }).ok, false, `(${e}, ${r}) نباید عبور کند`);
  }
});

test("تشخیص: خروجیِ سالم پذیرفته می‌شود، حتی با نویز دور و برش", () => {
  const good = '{"probe":1,"node":"v22.11.0","PORT":"3400"}';
  const r = classifyProbe({ exitCode: 0, raw: `Using proxy server\nnoise\n${good}\nConnection closed` });
  assert.equal(r.ok, true);
  assert.equal(r.flagsJson, good);
});

test("تشخیص: خروجیِ کاوش به evaluateFlags وصل می‌شود و ساختار همان‌جا سنجیده می‌شود", () => {
  const partial = '{"probe":1,"node":"v22.11.0"}';
  const r = classifyProbe({ exitCode: 0, raw: partial });
  assert.equal(r.ok, true, "تشخیص فقط می‌گوید «خواندیم»");
  assert.equal(evaluateFlags(r.flagsJson).ok, false, "کاملِ نبودنِ کلیدها را evaluateFlags می‌گیرد");
});

test("تشخیص: گزارش، خروجیِ پاک‌سازی‌شده را همراه دارد تا تشخیص ممکن باشد", () => {
  const r = classifyProbe({ exitCode: 2, raw: "Error: Response code 403 (Forbidden)" });
  assert.match(r.detail, /403/, "بدونِ متنِ واقعی، تشخیص دوباره کور می‌شود");
});

test("workflow: خروجیِ liara به فایل می‌رود و کدِ خروج جدا نگه داشته می‌شود", () => {
  // نسخهٔ شکسته: OUT=$(… | tr -d '\r') — کدِ خروجِ tr، و OUT هرگز دیده نمی‌شد.
  assert.ok(!/OUT=\$\(timeout/.test(WF), "خروجی دیگر نباید در یک متغیرِ چاپ‌نشده گم شود");
  assert.match(WF, /> "\$RAW" 2>&1\n\s*RC=\$\?/, "کدِ خروجِ خودِ دستور باید ثبت شود");
  assert.match(WF, /relay-gate\.mjs preflight "\$RAW" "\$RC"/);
});

test("workflow: فرمانِ کاوش از ماژول می‌آید، نه دست‌ساز در YAML", () => {
  assert.match(WF, /CMD="\$\(node scripts\/deploy\/relay-gate\.mjs probe-cmd\)"/);
  assert.ok(!/PROBE='const e=process\.env/.test(WF), "رشتهٔ دست‌ساز باید رفته باشد");
});

test("workflow: پیش‌پرواز هنوز راهِ عبور ندارد", () => {
  assert.ok(!/flags_checked/.test(WF), "هر ورودیِ «قبولش کن» یعنی دروازه دور زده می‌شود");
});

// ── درس‌های اجرای واقعیِ 34955555129 ────────────────────────────────────────
// انتشار موفق شد، ولی دفترداری وسط راه شکست و راستی‌آزمایی را با خودش برد.

test("workflow: راستی‌آزمایی پیش از دفترداری می‌آید", () => {
  const health = WF.indexOf("زنده‌بودن پس از انتشار");
  const accept = WF.indexOf("پذیرش — شاهدِ نسخه");
  const record = WF.indexOf("ثبتِ مبنای انتشار");
  assert.ok(health > -1 && accept > -1 && record > -1);
  assert.ok(health < record, "`/healthz` نباید پشتِ دفترداری بیفتد");
  assert.ok(accept < record, "پذیرش نباید پشتِ دفترداری بیفتد");
});

test("workflow: شکستِ یک گام، راستی‌آزماییِ چیزی که مستقر شده را پنهان نمی‌کند", () => {
  for (const step of ["زنده‌بودن پس از انتشار", "پذیرش — شاهدِ نسخه", "ثبتِ مبنای انتشار"]) {
    const i = WF.indexOf(`- name: ${step}`);
    const cond = WF.slice(i, i + 420);
    // `always()` تنها کافی نیست: باید به **نتیجهٔ واقعیِ انتشار** هم گره بخورد،
    // وگرنه پس از شکستِ پیش‌پرواز (outcome=skipped) سلامتِ یک انتشارِ
    // انجام‌نشده گزارش می‌شود.
    assert.match(cond, /if: always\(\) &&[\s\S]{0,60}steps\.publish\.outcome == 'success'/,
      `«${step}» باید به نتیجهٔ واقعیِ انتشار نگاه کند — شرط: ${cond.slice(0, 120)}`);
  }
});

test("workflow: مبنا دیگر با push کردنِ ref ثبت نمی‌شود", () => {
  // `git push -f origin refs/tags/...` را GitHub رد کرد، چون توکنِ GitHub App
  // حق ندارد refی بسازد که فایلِ workflow را نسبت به شاخهٔ پیش‌فرض عوض کند.
  assert.ok(!/git push .*refs\/tags/.test(WF), "push کردنِ تگ برگشته است");
  assert.ok(!/contents: write/.test(WF), "دیگر به نوشتن در مخزن نیازی نیست");
  assert.match(WF, /deployments: write/);
  assert.match(WF, /deployments\?environment=\$\{BASELINE_ENV\}/, "مبنا باید از همان‌جا خوانده شود");
});

test("workflow: شناسهٔ نسخه از تگِ ایمیج می‌آید، چون CLI شماره نمی‌دهد", () => {
  // خروجیِ واقعی: «✔ Release created.» بدونِ هیچ شماره‌ای. تنها شناسه:
  // «Successfully tagged apps/6a5351feb95bf1e50c1ee34f:7mwbs98ytrzw»
  assert.ok(!/grep -oE '\\\\bv\[0-9\]\+\\\\b'/.test(WF), "الگوی vN چیزی پیدا نمی‌کرد");
  assert.match(WF, /apps\/\[0-9a-f\]\+:\[0-9a-z\]\+/);
  const sample = "- Successfully tagged apps/6a5351feb95bf1e50c1ee34f:7mwbs98ytrzw";
  assert.match(sample, /apps\/[0-9a-f]+:[0-9a-z]+/, "الگو باید روی خروجیِ واقعی بگیرد");
});

import { readFileSync as _rf } from "node:fs";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Liara probe: noninteractive runner gets a TTY and preserves failure and quoted arguments", {
  skip: process.platform !== "linux",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "liara-probe-"));
  try {
    // Fake only the CLI/network boundary; execute the real production wrapper.
    writeFileSync(join(dir, "npx"), `#!/usr/bin/env node
const a = process.argv.slice(2);
if (!process.stdin.isTTY || !process.stdout.isTTY) process.exit(91);
if (process.stdout.columns !== 80 || process.stdout.rows !== 24) process.exit(93);
if (a[4] !== process.env.APP || a[6] !== process.env.LIARA_API_TOKEN || a[8] !== process.env.CMD) process.exit(92);
process.stdin.setRawMode(true);
console.log(JSON.stringify({ probe: 1 }));
process.exit(Number(process.env.FAKE_EXIT));
`, { mode: 0o700 });
    for (const code of [0, 7]) {
      const result = spawnSync("bash", ["scripts/deploy/liara-shell-probe.sh"], {
        encoding: "utf8", timeout: 10000,
        env: { ...process.env, PATH: dir + ":" + process.env.PATH,
          LIARA_CLI: "@liara/cli@9.5.1", APP: "fixture app",
          LIARA_API_TOKEN: "fixture-'-$()-token", CMD: "node%20-e%20fixture", FAKE_EXIT: String(code) },
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, code, result.stdout + result.stderr);
      assert.match(result.stdout, /"probe":1/);
      assert.ok(!result.stdout.includes("fixture-'-$()-token"));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const HEALTH_WF = _rf(new URL("../../.github/workflows/relay-health.yml", import.meta.url), "utf8");

function assertHealthCredentialScope(workflow) {
  const normalized = workflow.replace(/\r\n/g, "\n");
  const observer = [
    "      - name: Single passive health and storage receipt",
    "        if: always()",
    "        env:",
    "          RELAY_TOKEN: "+"$"+"{{ secrets.RELAY_TOKEN }}",
    "          LIARA_API_TOKEN: "+"$"+"{{ secrets.LIARA_API_TOKEN }}",
    "        run: node scripts/ops/relay-health-receipt.mjs",
  ].join("\n");
  assert.ok(normalized.includes(observer), "control-plane credential belongs only to the fixed passive observer step");
  const discovery = [
    "      - name: Single authorized discovery receipt",
    "        if: steps.preflight.outputs.authorized == 'true'",
    "        env:",
    "          DISCOVERY_OPERATION: "+"$"+"{{ inputs.operation }}",
    "          LIARA_API_TOKEN: "+"$"+"{{ secrets.LIARA_API_TOKEN }}",
    "        run: node reviewed/scripts/ops/liara-binding-discovery-runner.mjs --execute > liara-binding-discovery-receipt.json",
  ].join("\n");
  assert.ok(normalized.includes(discovery), 'discovery credential only after verified preflight');
  assert.ok(!normalized.replace(observer, "").replace(discovery, "").includes("LIARA_API_TOKEN"), "no credential outside the two exact scoped steps");
  assert.ok(!/liara.*deploy|deploy --app|--path|method:\s*["'](?:POST|PUT|PATCH|DELETE)|(?:-X|--request)\s+(?:POST|PUT|PATCH|DELETE)/i.test(normalized), "no deployment or mutation commands in health workflow");
}

test("health credential scope rejects extra use and write commands", () => {
  assertHealthCredentialScope(HEALTH_WF);
  for (const suffix of ["\n    LIARA_API_TOKEN: forbidden", "\n        run: curl -X POST https://example.invalid", "\n        run: liara deploy"]) {
    assert.throws(() => assertHealthCredentialScope(HEALTH_WF + suffix));
  }
});

test('discovery workflow is isolated, manual main attempt1, bounded and source-pinned',()=>{
  const w=HEALTH_WF.replace(/\r\n/g,'\n'), d=w.split('  discovery:\n')[1];
  assert.match(w,/options: \[health, discovery, market\]\n        default: health/);
  const scheduledMarket = w.split("  scheduled-market:")[1].split("  check:")[0];
  assert.ok(w.includes("cron: '17 * * * *'"));
  assert.ok(scheduledMarket.includes("if: github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && inputs.operation == 'market')"));
  assert.ok(scheduledMarket.includes("persist-credentials: false"));
  assert.ok(scheduledMarket.includes("https://arashsafari.org monitor"));
  assert.doesNotMatch(scheduledMarket, /secrets\.|RELAY_TOKEN|DEBUG_URL|HEALTH_URL/);
  assert.ok(w.includes("if: ${{ github.event_name == 'workflow_dispatch' && (inputs.operation == 'health' || inputs.operation == '') }}"));
  assert.ok(d.includes("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && github.run_attempt == 1 && inputs.operation == 'discovery'"));
  assert.match(w,/group: relay-health\n  cancel-in-progress: false/);
  assert.match(d,/timeout-minutes: 2\n    permissions:\n      contents: read/);
  assert.ok(!/curl|healthz|\/debug|RELAY_TOKEN/.test(d));
  assert.match(d,/if: always\(\) && steps.preflight.outputs.authorized == 'true'/);
  assert.match(d,/ref: \$\{\{ github.workflow_sha \}\}/);
  const m=JSON.parse(_rf(new URL('../ops/liara-discovery-source.json',import.meta.url),'utf8'));
  assert.ok(d.includes('ref: '+m.sourceCommit));
});

test('discovery trusted inline bootstrap rejects bad pins, symlinks and contexts before runner execution',()=>{
  const w=HEALTH_WF.replace(/\r\n/g,'\n');
  const body=w.split("  discovery:\n")[1].split("node --input-type=module <<'NODE'\n")[1].split('\n          NODE')[0].split('\n').map(l=>l.slice(10)).join('\n').replace(/^import .*;\n/gm,'');
  const manifest=JSON.parse(_rf(new URL('../ops/liara-discovery-source.json',import.meta.url),'utf8'));
  const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
  for(const mode of ['ok','wrong-main','wrong-source','wrong-context','pin','symlink','oversize','drift']){
    let runs=0;const handles=new Map();let next=0;
    const env={GITHUB_WORKFLOW_SHA:'a'.repeat(40),GITHUB_SHA:'a'.repeat(40),GITHUB_REPOSITORY:'safariarash7777-source/portfolio-platform',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ATTEMPT:'1',DISCOVERY_OPERATION:'discovery'};
    if(mode==='wrong-context')env.GITHUB_RUN_ATTEMPT='2';
    const bytes=p=>{if(p.startsWith('control/'))return Buffer.from(JSON.stringify(manifest));const r=spawnSync('git',['show','HEAD:'+p.slice('reviewed/'.length)],{maxBuffer:131072});assert.equal(r.status,0);assert.ok(Buffer.isBuffer(r.stdout)&&r.stdout.length<=131072);return r.stdout;};
    const fakefs={lstatSync:()=>({isDirectory:()=>true,isSymbolicLink:()=>mode==='symlink'}),constants:{O_RDONLY:0,O_NOFOLLOW:1,O_NONBLOCK:2},openSync:p=>{handles.set(++next,{bytes:bytes(p),calls:0});return next;},fstatSync:fd=>{const h=handles.get(fd);return {isFile:()=>true,size:mode==='oversize'?200000:h.bytes.length,ino:1,mtimeMs:mode==='drift'?h.calls++:1,ctimeMs:1};},readSync:(fd,b)=>{const v=handles.get(fd).bytes;v.copy(b);return v.length;},closeSync:fd=>handles.delete(fd)};
    const process={env,execPath:'mock-node',exitCode:0};
    const execFileSync=(cmd,args,options)=>{if(cmd==='mock-node'){runs++;assert.equal(args[1],'--preflight');return;}assert.equal(cmd,'git');if(args.length===2)return options.cwd==='control'?(mode==='wrong-main'?'c'.repeat(40):env.GITHUB_SHA):(mode==='wrong-source'?'c'.repeat(40):manifest.sourceCommit);const p=args[1].slice(5);return options.cwd==='control'?blob(bytes('control/'+p)):(mode==='pin'?'d'.repeat(40):manifest.files[p]);};
    // rev-parse HEAD and HEAD:path both have two args; discriminate explicitly.
    const git=(cmd,args,o)=>cmd==='git'&&args[1]!=='HEAD'? (o.cwd==='control'?blob(bytes('control/'+args[1].slice(5))):(mode==='pin'?'d'.repeat(40):manifest.files[args[1].slice(5)])):execFileSync(cmd,args,o);
    vm.runInNewContext(body,{fs:fakefs,createHash,execFileSync:git,Buffer,process,console:{log:value=>assert.equal(value.includes('PRIVATE'),false)}});
    assert.equal(runs,mode==='ok'?1:0,mode);assert.equal(process.exitCode,mode==='ok'?0:1,mode);assert.equal(handles.size,0);
  }
});

test("سلامت: یک workflowِ جدا هست که چیزی منتشر نمی‌کند", () => {
  // وگرنه تنها راهِ دیدنِ حالِ نسخهٔ مستقر «یک deploy دیگر» است، و چون
  // «استقرارِ بدونِ اختلال» خاموش است یعنی هر بررسی یک قطعیِ بی‌دلیل.
  assert.ok(!/liara.*deploy|deploy --app|--path/.test(HEALTH_WF), "این workflow نباید هیچ مسیرِ انتشاری داشته باشد");
  assertHealthCredentialScope(HEALTH_WF);
  assert.match(HEALTH_WF, /healthz/);
  assert.match(HEALTH_WF, /workflow_dispatch/);
  assert.ok(!/workflow_run/.test(HEALTH_WF), "نباید خودکار روی هر CI بیفتد");
});

test("سلامت: نبودِ RELAY_TOKEN «موفق» نمی‌شود، «در انتظار» می‌شود", () => {
  assert.match(HEALTH_WF, /status=pending/);
  assert.ok(!/status=passed[\s\S]{0,80}RELAY_TOKEN:-/.test(HEALTH_WF));
});

test("مبنا: فقط deploymentهای موفقِ همین محیط انتخاب می‌شوند", () => {
  // مخزن پر از رکوردِ Preview/Production از vercel[bot] و arsadata از
  // liara-cloud[bot] است؛ هیچ‌کدام نباید مبنای رله شوند.
  assert.match(WF, /deployments\?environment=\$\{BASELINE_ENV\}/, "فیلترِ محیط اجباری است");
  assert.match(WF, /deployments\/\$\{ID\}\/statuses/, "وضعیتِ هر رکورد باید خوانده شود");
  assert.match(WF, /if \[ "\$STATE" = "success" \]/, "فقط وضعیتِ success مبنا می‌شود");
});

test("ثبتِ سابقه: مسیرِ record_only هیچ چیزی منتشر نمی‌کند", () => {
  // ترمیمِ «انتشار گرفت، دفترداری نگرفت» نباید از راهِ انتشارِ تکراری باشد.
  for (const step of ["وجودِ توکن", "پیش‌پرواز — پرچم‌های واقعیِ اپِ زنده", "انتشار"]) {
    const i = WF.indexOf(`- name: ${step}`);
    assert.match(WF.slice(i, i + 200), /inputs\.record_only != true/,
      `«${step}» باید در حالتِ record_only اجرا نشود`);
  }
  const rec = WF.indexOf("- name: ثبتِ مبنای انتشار");
  assert.match(WF.slice(rec, rec + 260), /inputs\.record_only == true/);
});

test("ثبتِ سابقه: «منتشرشده» با «سلامتِ تأییدشده» یکی نمی‌شود", () => {
  const rec = WF.indexOf("- name: ثبتِ مبنای انتشار");
  assert.match(WF.slice(rec, rec + 1800), /health=جدا/,
    "وضعیتِ deployment نباید سلامت را ضمنی تأیید کند");
});
