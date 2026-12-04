import { brsFetch as fetch } from "./brsapi-transport.mjs";
import { isBrsLocalDeferral } from "./brsapi-policy.mjs";
import { notifyAdmissionRejection } from "./codal-admission-diagnostics.mjs";
import { createHash } from "node:crypto";
import { loadDecisionStatement, loadMonthlyDecision, monthlyDecisionTypeWithoutWorkbook } from "./codal-statement-source.mjs";
import { codalAccess, isCodalSourceDeferred } from "./codal-source-access.mjs";
// ماژول کدال — دریافت خودکار گزارش‌های بنیادی از وب‌سرویس کدالِ BrsApi.
// چرا این‌جا (رله): excel.codal.ir و codal.ir به IP خارجی پاسخ نمی‌دهند؛
// فقط هاست داخل ایران (لیارا) می‌تواند اکسل گزارش‌ها را دانلود کند.
//
// جریان داده:
//   ۱) Announcement.php (BrsApi) → فهرست اطلاعیه‌های هر نماد (category=1: صورت
//      مالی، category=3: فعالیت ماهانه) با link_excel.
//   ۲) دانلود «اکسل» کدال — در عمل یک صفحهٔ HTML چندجدولی است (GetAll)؛ با
//      پارسر سبکِ همین فایل (بدون وابستگی npm) جدول‌ها استخراج می‌شوند.
//   ۳) نرمال‌سازی به قرارداد CodalN10Data / CodalN30Data (lib/fundamental/types.ts)
//      — دقیقاً همان شکلی که UI می‌خواند؛ اعتبارسنجی حسابی (فروش−بها=ناخالص).
//   ۴) درج در جدول append-only «codal_reports» با dedup روی source_url.
//
// قانون دادهٔ پروژه: «هیچ عدد ساختگی» — اگر پارس یک قلم قطعی نبود، null می‌ماند
// و ردیف با data=null فقط به‌عنوان متادیتای اطلاعیه ثبت می‌شود (raw همیشه هست).
// ─────────────────────────────────────────────────────────────────────────────

const BRSAPI_KEY = process.env.BRSAPI_KEY || "";
const BRSAPI_BASE = (process.env.BRSAPI_BASE || "https://Api.BrsApi.ir").replace(/\/+$/, "");
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// فاصلهٔ اجرای چرخهٔ موتور v3 — پیش‌فرض ۳ ساعت؛ گزارش کدال روزی چند بار بیشتر عوض نمی‌شود.
export const CODAL_INTERVAL_MS = Number(process.env.CODAL_INTERVAL_MS || 3 * 60 * 60 * 1000);

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const HDRS = { Accept: "application/json", "User-Agent": BROWSER_UA };

const errMsg = (e) => (e && e.name === "TimeoutError" ? "timeout" : e?.message ?? String(e));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── ابزار اعداد و تاریخ فارسی ─────────────────────────────────────────────── */

const FA_DIGITS = { "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9", "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9" };
function faToEnDigits(s) {
  return String(s ?? "").replace(/[۰-۹٠-٩]/g, (d) => FA_DIGITS[d] ?? d);
}

/** عدد از سلول جدول کدال؛ پرانتز = منفی؛ جداکنندهٔ هزارگان حذف می‌شود. */
function cellNum(s) {
  if (s == null) return null;
  let t = faToEnDigits(String(s)).replace(/[,\u066C\u200c\s]/g, "").trim();
  if (!t || t === "-" || t === "--") return null;
  let neg = false;
  const m = t.match(/^\((.*)\)$/);
  if (m) { neg = true; t = m[1]; }
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return neg ? -n : n;
}

/** تاریخ جلالی «۱۴۰۴/۱۲/۲۹» → "1404-12-29" (رشتهٔ قرارداد UI). */
function jalaliStr(s) {
  const t = faToEnDigits(String(s ?? "")).trim();
  const m = t.match(/(1[34]\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

/** جلالی → میلادی (برای ستون date دیتابیس). الگوریتم استاندارد jalaali. */
function jalaliToGregorian(jy, jm, jd) {
  jy = Number(jy); jm = Number(jm); jd = Number(jd);
  const jyd = jy + 1595;
  let days = -355668 + 365 * jyd + Math.floor(jyd / 33) * 8 + Math.floor(((jyd % 33) + 3) / 4) + jd
    + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  let gy = 400 * Math.floor(days / 146097); days %= 146097;
  if (days > 36524) { gy += 100 * Math.floor(--days / 36524); days %= 36524; if (days >= 365) days++; }
  gy += 4 * Math.floor(days / 1461); days %= 1461;
  if (days > 365) { gy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  let gd = days + 1;
  const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const gdm = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > gdm[gm]; gm++) gd -= gdm[gm];
  return `${gy}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
}

function jalaliStrToGregorian(j) {
  if (!j) return null;
  const m = j.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  try { return jalaliToGregorian(m[1], m[2], m[3]); } catch { return null; }
}

/* ── پارس HTML جدولی کدال (بدون وابستگی) ───────────────────────────────────── */

/** استخراج همهٔ جدول‌های HTML به‌صورت آرایهٔ [ [row][cell] ]. */
export function parseHtmlTables(html) {
  const tables = [];
  const tableRe = /<table[\s\S]*?<\/table>/gi;
  const rowRe = /<tr[\s\S]*?<\/tr>/gi;
  const cellRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
  for (const tm of html.match(tableRe) ?? []) {
    const rows = [];
    for (const rm of tm.match(rowRe) ?? []) {
      const cells = [];
      let c;
      cellRe.lastIndex = 0;
      while ((c = cellRe.exec(rm))) {
        const text = c[1]
          .replace(/<br\s*\/?>/gi, " ")
          .replace(/<[^>]+>/g, "")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/\s+/g, " ")
          .trim();
        cells.push(text);
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length) tables.push(rows);
  }
  return tables;
}

/** نرمال‌سازی برچسب برای تطبیق: حذف فاصله/نیم‌فاصله/کشیده و یکسان‌سازی ی/ک عربی-فارسی. */
function normLabel(s) {
  return String(s ?? "")
    .replace(/[\s\u200c\u200f\u200e\u00a0\u0640]+/g, "")
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[()\u200d‌]/g, "");
}

/** جست‌وجوی یک ردیف درون یک جدول مشخص با برچسب نرمال‌شده. */
function rowIn(table, labels) {
  const wanted = labels.map(normLabel);
  for (const row of table) {
    const label = normLabel(row[0]);
    if (!label) continue;
    if (wanted.some((l) => label.includes(l))) {
      // ستون ۱ = دورهٔ جاری، ستون ۲ = دورهٔ مشابه قبل (ساختار تأییدشدهٔ ن-۱۰).
      return { value: cellNum(row[1]), prior: cellNum(row[2]) };
    }
  }
  return null;
}

/** پیداکردن جدول صورت سود و زیان: تنها جدولی که هم «درآمدهای عملیاتی»
 * و هم «سود(زیان) خالص» دارد (نه جدول تاریخچهٔ ۵ساله و نه ترازنامه). */
function findIncomeTable(tables) {
  for (const t of tables) {
    let hasRevenue = false, hasNet = false, hasGross = false;
    for (const row of t) {
      const l = normLabel(row[0]);
      if (l === normLabel("درآمدهای عملیاتی") || l === normLabel("جمع درآمدهای عملیاتی")) hasRevenue = true;
      if (l.includes(normLabel("سود(زیان)خالص")) && !l.includes(normLabel("هرسهم")) && !l.includes(normLabel("عملیاتمتوقف")) && !l.includes(normLabel("درحالتداوم"))) hasNet = true;
      if (l.includes(normLabel("سود(زیان)ناخالص"))) hasGross = true;
    }
    if (hasRevenue && hasNet && hasGross) return t;
  }
  return null;
}

/* ── نرمال‌سازی ن-۱۰ (صورت‌های مالی) ────────────────────────────────────────── */

/** جدول سود و زیان بانک/بیمه: به جای «درآمدهای عملیاتی»، «درآمد تسهیلات اعطایی»
 * (بانک) یا «درآمد حق بیمه» (بیمه) + «درآمد عملیاتی» + «سود(زیان)خالص» دارد.
 * (تأییدشده با اکسل واقعی ونوین FY1404 — جدول ۳۵سطری پس از عنوان «صورت سود و زیان».) */
function findBankIncomeTable(tables) {
  for (const t of tables) {
    let hasCoreRevenue = false, hasNet = false, hasOpIncome = false;
    for (const row of t) {
      const l = normLabel(row[0]);
      if (l.startsWith(normLabel("درآمد تسهیلات اعطایی")) || l.startsWith(normLabel("درآمد حق بیمه"))) hasCoreRevenue = true;
      if (l === normLabel("درآمد عملیاتی") || l === normLabel("جمع درآمدهای عملیاتی")) hasOpIncome = true;
      if (l === normLabel("سود(زیان)خالص") || l === normLabel("سود (زيان) خالص")) hasNet = true;
    }
    if (hasCoreRevenue && hasOpIncome && hasNet) return t;
  }
  return null;
}

/** نرمال‌سازی صورت سود و زیان بانک/بیمه به همان قرارداد IncomeStatement:
 * revenue=درآمد عملیاتی، cogs=هزینه سود سپرده‌ها (بانک) / هزینه خسارت (بیمه)،
 * gross/op/net/eps مطابق سطرهای استاندارد. اعتبارسنجی: ناخالص ≈ درآمد+هزینه ±۲٪.
 * اگر رد شد null (هیچ عدد ساختگی — قانون ۳). */
export function normalizeN10Bank(tables, meta) {
  const inc = findBankIncomeTable(tables);
  if (!inc) return null;

  const isInsurance = inc.some((r) => normLabel(r[0]).startsWith(normLabel("درآمد حق بیمه")));
  const revenue = rowIn(inc, ["درآمد عملیاتی", "جمع درآمدهای عملیاتی"]);
  const cogs = isInsurance
    ? rowIn(inc, ["هزینه خسارت", "هزینه‌های بیمه‌ای", "هزینه های بیمه ای"])
    : rowIn(inc, ["هزینه سود سپرده", "هزينه سود سپرده"]);
  const gross = rowIn(inc, ["سود(زیان) ناخالص", "سود (زيان) ناخالص"]);
  const op = rowIn(inc, ["سود(زیان) عملیاتی", "سود (زيان) عملياتى"]);

  // سود خالص نهایی — تطبیق دقیق (نه «عملیات در حال تداوم» و نه «هر سهم»).
  let net = null;
  for (const row of inc) {
    const l = normLabel(row[0]);
    if (l === normLabel("سود(زیان) خالص") || l === normLabel("سود (زيان) خالص")) {
      net = { value: cellNum(row[1]), prior: cellNum(row[2]) };
    }
  }
  if (!net) net = rowIn(inc, ["سود(زیان) خالص عملیات در حال تداوم"]);

  // EPS — اولویت با «سود (زیان) خالص هر سهم» (رقم رسمی نهایی؛ ونوین: ۷۷۳)،
  // سپس «ناشی از عملیات در حال تداوم»/«پایه هر سهم» — فقط سطر عدددار و غیرصفر
  // (در بانک‌ها سطر «سود(زیان) پایه هر سهم» گاه ۰ است — ونوین).
  const epsFind = (labels) => {
    for (const row of inc) {
      const l = normLabel(row[0]);
      if (!l || !labels.some((w) => l.includes(normLabel(w)) || l.startsWith(normLabel(w)))) continue;
      const v = cellNum(row[1]);
      if (v !== null && v !== 0) return { value: v, prior: cellNum(row[2]) };
    }
    return null;
  };
  const eps = epsFind(["خالص هر سهم"]) ?? epsFind(["ناشی از عملیات در حال تداوم", "پایه هر سهم"]);

  if (!revenue || revenue.value === null || !net || net.value === null) return null;

  // اعتبارسنجی حسابی: ناخالص ≈ درآمد عملیاتی + هزینه (در اکسل منفی) با تلورانس ۲٪.
  if (gross && gross.value !== null && cogs && cogs.value !== null) {
    const calc = revenue.value + cogs.value;
    const tol = Math.max(Math.abs(gross.value) * 0.02, 10);
    if (Math.abs(calc - gross.value) > tol) return null; // جدول اشتباه — درج نکن
  }

  const mkIncome = (which) => ({
    revenue: which === "cur" ? revenue.value : revenue.prior,
    cogs: cogs && cogs[which === "cur" ? "value" : "prior"] !== null ? Math.abs(cogs[which === "cur" ? "value" : "prior"]) : 0,
    gross_profit: gross && gross[which === "cur" ? "value" : "prior"] !== null ? gross[which === "cur" ? "value" : "prior"] : 0,
    operating_profit: op && op[which === "cur" ? "value" : "prior"] !== null ? op[which === "cur" ? "value" : "prior"] : 0,
    net_profit: which === "cur" ? net.value : net.prior,
    ...(eps && eps[which === "cur" ? "value" : "prior"] !== null ? { eps_rial: eps[which === "cur" ? "value" : "prior"] } : {}),
  });

  const cur = mkIncome("cur");
  let prior;
  if (revenue.prior !== null && net.prior !== null) prior = mkIncome("prior");

  // سرمایه: سطر «سرمایه» در انتهای همین جدول (ساختار تأییدشدهٔ ونوین).
  let capital = 0;
  for (const row of inc) {
    const l = normLabel(row[0]);
    if (l === normLabel("سرمایه") || l === normLabel("سرمايه")) {
      const v = cellNum(row[1]);
      if (v !== null && v > 0) capital = v;
    }
  }

  return {
    symbol: meta.symbol,
    company_name: meta.company_name,
    report_kind: "ن-۱۰",
    statement_type: isInsurance ? "insurance" : "bank",
    period_end: meta.period_end,
    period_months: meta.period_months,
    audited: meta.audited,
    restated_prior: false,
    unit: "میلیون ریال",
    capital,
    standalone: prior ? { ...cur, prior } : cur,
  };
}

/** از جدول‌های اکسل ن-۱۰، CodalN10Data می‌سازد؛ فقط از جدول صورت سود و زیان،
 * با اعتبارسنجی حسابی سخت‌گیرانه؛ اگر رد شد null (هیچ عدد ساختگی). */
export function normalizeN10(tables, meta) {
  const inc = findIncomeTable(tables);
  // بانک/بیمه صورت سود و زیان متفاوتی دارند (بدون «بهای تمام‌شده»/«ناخالص» صنعتی) — مسیر جدا.
  if (!inc) return normalizeN10Bank(tables, meta);

  const revenue = rowIn(inc, ["درآمدهای عملیاتی"]);
  const cogs = rowIn(inc, ["بهای تمام شده درآمد", "بهاى تمام شده درآمد", "بهای تمام‌شده"]);
  const gross = rowIn(inc, ["سود(زیان) ناخالص", "سود (زيان) ناخالص"]);
  const op = rowIn(inc, ["سود(زیان) عملیاتی", "سود (زيان) عملياتى"]);
  // سود خالص نهایی — نه «عملیات در حال تداوم» و نه «هر سهم».
  let net = null;
  for (const row of inc) {
    const l = normLabel(row[0]);
    if (l === normLabel("سود(زیان) خالص") || l === normLabel("سود (زيان) خالص")) {
      net = { value: cellNum(row[1]), prior: cellNum(row[2]) };
    }
  }
  if (!net) net = rowIn(inc, ["سود(زیان) خالص عملیات در حال تداوم"]);
  // EPS: ردیف «ناشی از عملیات در حال تداوم» یا «سود(زیان) پایه هر سهم».
  // فقط ردیفی که مقدار عددی دارد (ردیف عنوان «سود(زیان) پایه هر سهم:» خالی است).
  let eps = null;
  for (const row of inc) {
    const l = normLabel(row[0]);
    if (!l) continue;
    const isEpsRow = l.startsWith(normLabel("ناشی از عملیات در حال تداوم"))
      || l.includes(normLabel("پایه هر سهم")) || l.includes(normLabel("خالص هر سهم"));
    if (!isEpsRow) continue;
    const v = cellNum(row[1]);
    if (v !== null) { eps = { value: v, prior: cellNum(row[2]) }; break; }
  }

  // حداقل لازم: فروش و سود خالص دورهٔ جاری.
  if (!revenue || revenue.value === null || !net || net.value === null) return null;

  // اعتبارسنجی حسابی: ناخالص ≈ فروش + بها (بها در اکسل منفی است) با تلورانس ۲٪.
  if (gross && gross.value !== null && cogs && cogs.value !== null) {
    const calc = revenue.value + cogs.value; // cogs منفی
    const tol = Math.max(Math.abs(gross.value) * 0.02, 10);
    if (Math.abs(calc - gross.value) > tol) return null; // جدول اشتباه — درج نکن
  }

  const mkIncome = (which) => ({
    revenue: which === "cur" ? revenue.value : revenue.prior,
    cogs: cogs && cogs[which === "cur" ? "value" : "prior"] !== null ? Math.abs(cogs[which === "cur" ? "value" : "prior"]) : 0,
    gross_profit: gross && gross[which === "cur" ? "value" : "prior"] !== null ? gross[which === "cur" ? "value" : "prior"] : 0,
    operating_profit: op && op[which === "cur" ? "value" : "prior"] !== null ? op[which === "cur" ? "value" : "prior"] : 0,
    net_profit: which === "cur" ? net.value : net.prior,
    ...(eps && eps[which === "cur" ? "value" : "prior"] !== null ? { eps_rial: eps[which === "cur" ? "value" : "prior"] } : {}),
  });

  const cur = mkIncome("cur");
  let prior;
  if (revenue.prior !== null && net.prior !== null) prior = mkIncome("prior");

  // سرمایه از جدول تغییرات حقوق مالکانه (ستون «سرمایه»، ردیف «مانده...»).
  let capital = 0;
  for (const t of tables) {
    const hdr = t[0] ?? [];
    const cCap = hdr.findIndex((c) => normLabel(c) === normLabel("سرمایه"));
    if (cCap < 1) continue;
    for (const row of t.slice(1)) {
      if (normLabel(row[0]).includes(normLabel("مانده"))) {
        const v = cellNum(row[cCap]);
        if (v !== null && v > 0) capital = v; // آخرین مانده = سرمایهٔ فعلی
      }
    }
    if (capital) break;
  }

  return {
    symbol: meta.symbol,
    company_name: meta.company_name,
    report_kind: "ن-۱۰",
    period_end: meta.period_end,
    period_months: meta.period_months,
    audited: meta.audited,
    restated_prior: false,
    unit: "میلیون ریال",
    capital,
    standalone: prior ? { ...cur, prior } : cur,
  };
}

/* N10 prospective admission: context and observed values, without changing pv2
 * numeric normalization. Legacy table-only parsing and N30 remain unchanged. */
function n10Text(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&zwnj;/gi, "\u200c")
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, code) => {
      const n = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }).replace(/\s+/g, " ").trim();
}

/** Only explicit table-containet/table-container ownership supplies context.
 * No workbook, heading, nearest-text or ancestor-description fallback. Spans are
 * UTF-16 offsets into the original HTML, end-exclusive. */
export function extractN10Tables(html) {
  const root = { tag: "root", start: 0, end: html.length, closed: true, parent: null };
  const stack = [root], nodes = [], tables = [];
  const tokens = /<!--[\s\S]*?-->|<![^>]*>|<\/?([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const voids = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  let token;
  while ((token = tokens.exec(html))) {
    if (!token[1]) continue;
    const tag = token[1].toLowerCase();
    if (token[0].startsWith("</")) {
      let at = stack.length - 1;
      while (at > 0 && stack[at].tag !== tag) at--;
      if (!at) continue;
      for (let i = stack.length - 1; i >= at; i--) {
        const node = stack.pop(); node.end = tokens.lastIndex;
        node.closed = i === at;
        if (!node.closed) node.malformed = true;
      }
      continue;
    }
    const cls = token[0].match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const node = { tag, start: token.index, openEnd: tokens.lastIndex, end: tokens.lastIndex, closed: false, parent: stack.at(-1),
      classes: String(cls?.[1] ?? cls?.[2] ?? cls?.[3] ?? "").toLowerCase().split(/\s+/) };
    nodes.push(node); if (tag === "table") tables.push(node);
    if (["script", "style"].includes(tag)) {
      const close = new RegExp(`</${tag}\\s*>`, "gi"); close.lastIndex = tokens.lastIndex;
      const end = close.exec(html);
      node.end = end ? close.lastIndex : html.length; node.closed = !!end;
      tokens.lastIndex = node.end; continue;
    }
    if (voids.has(tag) || /\/\s*>$/.test(token[0])) node.closed = true;
    else stack.push(node);
  }
  const isContainer = n => ["div", "section"].includes(n.tag) &&
    n.classes.some(c => c === "table-containet" || c === "table-container");
  const owner = node => {
    for (let n = node; n && n !== root; n = n.parent) if (isContainer(n)) return n;
    return null;
  };
  return tables.map((table, index) => {
    const context = owner(table);
    const owned = context ? nodes.filter(n => owner(n) === context) : [];
    const titles = owned.filter(n => n.classes.includes("table-title"));
    const descriptions = owned.filter(n => n.classes.includes("table-description"));
    const tableHtml = html.slice(table.start, table.end);
    const geometry = nodes.filter(n => ["td", "th"].includes(n.tag) && n.start > table.start && n.end <= table.end);
    const badSpan = geometry.some(n => {
      const opening = html.slice(n.start, n.openEnd);
      const colspan = opening.match(/\bcolspan\s*=\s*["']?([^\s"'>]+)/i);
      const rowspan = opening.match(/\browspan\s*=\s*["']?([^\s"'>]+)/i);
      return (colspan && colspan[1] !== "1") || (n.tag === "td" && rowspan && rowspan[1] !== "1");
    });
    const text = list => list.length === 1 ? n10Text(html.slice(list[0].start, list[0].end)) : "";
    return {
      index, rows: parseHtmlTables(tableHtml)[0] ?? [],
      localTitle: text(titles), localDescription: text(descriptions),
      span: { start: context?.start ?? table.start, end: context?.end ?? table.end },
      contextValid: !!context?.closed && table.closed && titles.length === 1 && descriptions.length === 1 &&
        [...titles, ...descriptions].every(n => n.closed && n.end <= table.start) &&
        owned.filter(n => n.tag === "table").length === 1 && owned.every(n => !n.malformed),
      columnsAmbiguous: !!badSpan || /<(script|style)\b/i.test(tableHtml),
    };
  });
}

// Monetary observations bound the header of this table only; EPS rows below
// them are not evidence for the amount columns' unit or statement scope.
function n10Headers(context) {
  const core = new Set([null, "bank", "insurance"].flatMap(kind => Object.values(n10Core(context.rows, kind))).filter(Boolean));
  const firstData = context.rows.findIndex(r => core.has(r) ||
    (normLabel(r[0]).includes("مانده") && r.slice(1).some(cell => Number.isFinite(cellNum(cell)))));
  return context.rows.slice(0, firstData < 0 ? context.rows.length : firstData);
}

function n10Scope(context) {
  const headers = n10Headers(context).flat().map(normLabel);
  const texts = [context.localTitle, context.localDescription].map(normLabel).concat(headers);
  const text = texts.join(" ");
  const statement = "(?:صورتسودوزیان|صورتتغییرات(?:در)?حقوقمالکانه)";
  const marker = "(?:جداگانه|غیرتلفیقی|مستقل)(?:شرکتاصلی)?|شرکتاصلی";
  const controlled = new RegExp(statement + "(?:" + marker + ")(?=[-،:؛]*(?:$|دوره|ارقام|مبالغ|مبلغ))");
  const candidate = new RegExp(statement + "(?:" + marker + ")", "g");
  const bareHeader = new RegExp("^(?:" + marker + ")$");
  if (texts.some(t => [...t.matchAll(candidate)].some(m => controlled.exec(t.slice(m.index))?.index !== 0)) ||
      headers.some(t => /^(?:جداگانه|غیرتلفیقی|مستقل)/.test(t) && !bareHeader.test(t))) return null;
  const explicit = texts.some(t => controlled.test(t)) || headers.some(t => bareHeader.test(t));
  const consolidated = /تلفیقی/.test(text.replace(/غیرتلفیقی/g, ""));
  if (/زیرمجموعه|نیست|نمیباشد|غیرمستقل/.test(text) || (explicit && consolidated)) return null;
  return consolidated ? "consolidated" : explicit ? "standalone" : null;
}

function n10Million(context) {
  const text = [context.localTitle, context.localDescription, ...n10Headers(context).flat()]
    .map(value => normLabel(value)
      // Only explicit unscaled rial/share annotations have a separate dimension.
      // Mixed or scaled amount declarations remain visible and must agree.
      .replace(/سود(?:زیان)?(?:خالص|پایه)?هرسهم[–\-:]*ریال|(^|[؛،;])ریال(?:\/(?:هر)?سهم|بهازایهرسهم)(?=$|[؛،;])/g, "$1"))
    .join("\n");
  if (/نیست|نمیباشد/.test(normLabel(text))) return false;
  const units = [...text.matchAll(/(?:(میلیون|هزار|میلیارد)\s*)?(ریال|تومان|دلار|یورو)/g)]
    .map(m => (m[1] ? m[1] + " " : "") + m[2]);
  return units.length > 0 && units.every(u => u === "میلیون ریال");
}

function n10Dates(text) {
  return [...faToEnDigits(text).matchAll(/(1[34]\d{2})[\/-](\d{1,2})[\/-](\d{1,2})/g)]
    .filter(m => +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= (+m[2] <= 6 ? 31 : 30))
    .map(m => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
}

function n10Period(context, meta, coreRows) {
  const firstData = Math.min(...coreRows.map(r => context.rows.indexOf(r)));
  const headers = context.rows.slice(0, firstData);
  const current = [...new Set(headers.flatMap(r => n10Dates(r[1] ?? "")))];
  const prior = [...new Set(headers.flatMap(r => n10Dates(r[2] ?? "")))];
  const getMonths = text => [...faToEnDigits(text).matchAll(/دوره\s*(\d{1,2})\s*ماهه/g)].map(m => +m[1]);
  const contextMonths = getMonths(context.localTitle + " " + context.localDescription);
  const months = [...contextMonths, ...getMonths(headers.map(r => r[1] ?? "").join(" "))];
  if (current.length !== 1 || current[0] !== meta.period_end || !months.length ||
      months.some(n => n !== meta.period_months) || ![1, 3, 6, 9, 12].includes(meta.period_months) || prior.length > 1) return null;
  if (prior.length) {
    const c = current[0].split("-").map(Number), p = prior[0].split("-").map(Number);
    const priorMonths = getMonths(headers.map(r => r[2] ?? "").join(" "));
    const evidence = priorMonths.length ? priorMonths : contextMonths;
    if (!evidence.length || evidence.some(n => n !== meta.period_months) ||
        p[0] !== c[0] - 1 || p[1] !== c[1] || Math.abs(p[2] - c[2]) > 1) return null;
  } else if (coreRows.some(r => cellNum(r[2]) !== null)) return null;
  return { prior: prior.length === 1 };
}

function n10Core(rows, bankKind) {
  const pick = predicate => {
    const found = rows.filter(r => predicate(normLabel(r[0])));
    return found.length === 1 ? found[0] : null;
  };
  const has = (label, patterns) => patterns.some(p => label.includes(normLabel(p)));
  return {
    revenue: pick(l => bankKind ? ["درآمد عملیاتی", "جمع درآمدهای عملیاتی"].some(p => l === normLabel(p))
      : ["درآمدهای عملیاتی", "جمع درآمدهای عملیاتی"].some(p => l === normLabel(p))),
    cogs: pick(l => has(l, bankKind === "insurance" ? ["هزینه خسارت", "هزینه‌های بیمه‌ای", "هزینه های بیمه ای"]
      : bankKind ? ["هزینه سود سپرده"] : ["بهای تمام شده درآمد", "بهاى تمام شده درآمد", "بهای تمام‌شده"])),
    gross_profit: pick(l => l === normLabel("سود(زیان) ناخالص")),
    operating_profit: pick(l => l === normLabel("سود(زیان) عملیاتی")),
    net_profit: pick(l => l === normLabel("سود(زیان) خالص")),
  };
}

/** Strictly restrict new admission; never synthesize nullable fields or alter a
 * valid pv2 numeric result. Unknown/incompatible contexts return null. */
export function admitN10Html(html, meta, onRejected) {
  const reject = reason => notifyAdmissionRejection(onRejected, "ن-۱۰", reason);
  try {
    const contexts = extractN10Tables(html);
    const incomes = contexts.filter(c => findIncomeTable([c.rows]) || findBankIncomeTable([c.rows]));
    let contextReason;
    if (incomes.some(c => {
      const invalid = !c.contextValid || c.columnsAmbiguous || !n10Scope(c);
      if (invalid) contextReason = !c.contextValid ? "context_invalid" : c.columnsAmbiguous ? "geometry_ambiguous" : "scope_unknown";
      return invalid;
    })) return reject(contextReason);
    const independent = incomes.filter(c => n10Scope(c) === "standalone");
    if (independent.length !== 1) return reject(independent.length === 0 ? "scope_unsupported" : "statement_ambiguous");
    const inc = independent[0];
    if (!n10Million(inc)) return reject("unit_unverified");
    const isBank = !!findBankIncomeTable([inc.rows]);
    if (isBank && findIncomeTable([inc.rows])) return reject("statement_ambiguous");
    const bankKind = isBank ? (inc.rows.some(r => normLabel(r[0]).startsWith(normLabel("درآمد حق بیمه"))) ? "insurance" : "bank") : null;
    const core = n10Core(inc.rows, bankKind);
    if (Object.values(core).some(r => !r || !Number.isFinite(cellNum(r[1])))) return reject("values_unobserved");
    const period = n10Period(inc, meta, Object.values(core));
    if (!period) return reject("period_unverified");
    if (period.prior && Object.values(core).some(r => !Number.isFinite(cellNum(r[2])))) return reject("values_unobserved");
    for (const col of period.prior ? [1, 2] : [1]) {
      const gross = cellNum(core.gross_profit[col]);
      if (Math.abs(cellNum(core.revenue[col]) + cellNum(core.cogs[col]) - gross) > Math.max(Math.abs(gross) * .02, 10)) return reject("arithmetic_mismatch");
    }
    let capital;
    const legacyTables = [inc.rows];
    if (isBank) {
      const caps = inc.rows.filter(r => normLabel(r[0]) === normLabel("سرمایه"));
      if (caps.length !== 1 || !Number.isFinite(cellNum(caps[0][1])) || cellNum(caps[0][1]) <= 0) return reject("capital_unverified");
      capital = cellNum(caps[0][1]);
    } else {
      const equities = contexts.filter(c => c.contextValid && !c.columnsAmbiguous && n10Scope(c) === "standalone" &&
        n10Million(c) && /تغییرات(?:در)?حقوقمالکانه/.test(normLabel(c.localTitle)));
      const proofs = [];
      for (const c of equities) {
        const months = [...faToEnDigits(c.localTitle + " " + c.localDescription).matchAll(/دوره\s*(\d{1,2})\s*ماهه/g)].map(m => +m[1]);
        const dates = [...new Set(n10Dates(c.localTitle + " " + c.localDescription))];
        if (!months.length || months.some(n => n !== meta.period_months) || dates.length !== 1 || dates[0] !== meta.period_end) continue;
        const columns = (c.rows[0] ?? []).flatMap((cell, col) => normLabel(cell) === normLabel("سرمایه") ? [col] : []);
        if (columns.length !== 1 || columns[0] < 1) continue;
        const col = columns[0];
        const balances = c.rows.slice(1).filter(r => normLabel(r[0]).includes(normLabel("مانده")) && Number.isFinite(cellNum(r[col])) && cellNum(r[col]) > 0);
        const last = balances.at(-1);
        const current = c.rows.slice(1).filter(r => normLabel(r[0]).includes(normLabel("مانده")) && n10Dates(r[0]).length === 1 && n10Dates(r[0])[0] === meta.period_end);
        if (current.length === 1 && last === current[0]) proofs.push({ rows: c.rows, value: cellNum(last[col]) });
      }
      if (proofs.length !== 1) return reject("capital_unverified");
      capital = proofs[0].value; legacyTables.push(proofs[0].rows);
    }
    const data = isBank ? normalizeN10Bank(legacyTables, meta) : normalizeN10(legacyTables, meta);
    if (!data || data.capital !== capital || data.unit !== "میلیون ریال") return reject("normalized_identity_mismatch");
    for (const [name, row] of Object.entries(core)) {
      if (data.standalone[name] !== (name === "cogs" ? Math.abs(cellNum(row[1])) : cellNum(row[1]))) return reject("normalized_identity_mismatch");
      if (period.prior && data.standalone.prior?.[name] !== (name === "cogs" ? Math.abs(cellNum(row[2])) : cellNum(row[2]))) return reject("normalized_identity_mismatch");
    }
    const primaryEps = inc.rows.filter(r => normLabel(r[0]).includes(normLabel("خالص هر سهم")));
    const fallbackEps = inc.rows.filter(r => /ناشیازعملیاتدرحالتداوم|پایههرسهم/.test(normLabel(r[0])) && cellNum(r[1]) !== null);
    const epsRows = primaryEps.length ? primaryEps : fallbackEps;
    if (epsRows.length > 1) return reject("eps_unverified");
    if (epsRows.length) {
      const row = epsRows[0], label = normLabel(row[0]);
      if (!label.includes("ریال") || /هزارریال|میلیونریال|تومان/.test(label) ||
          !Number.isFinite(cellNum(row[1])) || data.standalone.eps_rial !== cellNum(row[1]) ||
          (period.prior && (!Number.isFinite(cellNum(row[2])) || data.standalone.prior?.eps_rial !== cellNum(row[2])))) return reject("eps_unverified");
    } else if (data.standalone.eps_rial !== undefined) return reject("eps_unverified");
    if (!period.prior && data.standalone.prior) return reject("period_unverified");
    return data;
  } catch { return reject("internal_exception"); }
}

/* ── نرمال‌سازی ن-۳۰ (فعالیت ماهانه) ────────────────────────────────────────── */

/** از جدول‌های اکسل ن-۳۰، CodalN30Data می‌سازد.
 * ساختار تأییدشدهٔ جدول محصول (شبندر ۱۴۰۵/۰۳): دو سطر سرستون —
 * سطر ۰ = بلوک‌های دوره (تجمعی قبل، اصلاحات، تجمعی اصلاح‌شده، «دوره یک ماهه»،
 * تجمعی جاری، تجمعی سال قبل)، سطر ۱ = زیرستون‌ها. در سطر داده (۲۶ سلول):
 * ستون ۰=نام، ۱=واحد، بلوک «دوره یک ماهه» = ستون‌های ۱۳–۱۶ (تولید، فروش، نرخ، مبلغ)،
 * بلوک تجمعی جاری = ۱۷–۲۰. اعتبارسنجی: مبلغ ≈ فروش×نرخ÷10^6 (±۵٪). */

/* ── واحدِ مبلغ: استخراج، نه اعلام ───────────────────────────────────────────
 *
 * ⚠️ نوشتنِ `unit: "میلیون ریال"` به‌صورت ثابت، **اثباتِ استخراجِ واحد نیست** —
 * یک فرض است که شکلِ داده به خودش گرفته. اگر روزی قالبِ کدال عوض شود یا ستون‌ها
 * جابه‌جا شوند، همان ثابت با اطمینانِ کامل عددِ غلط را «میلیون ریال» برچسب
 * می‌زند.
 *
 * دو شاهدِ مستقل استفاده می‌شود:
 *   ۱. **سربرگ** — کدال معمولاً «ارقام به میلیون ریال» یا «مبلغ (میلیون ریال)»
 *      را در بالای جدول می‌نویسد.
 *   ۲. **سازگاریِ حسابی** — در ن-۳۰ رابطهٔ `مبلغ ≈ مقدار × نرخ ÷ مقیاس` برقرار
 *      است. اگر مقیاسِ ۱۰^۶ جواب بدهد، مبلغ به میلیون ریال است؛ اگر ۱ جواب
 *      بدهد، به ریال. این یک اندازه‌گیری روی خودِ همان گزارش است، نه یک عادت.
 *
 * تعارضِ این دو ⇒ `null`. قالبِ ناشناخته ⇒ `null`. و ردیفی با واحدِ `null`
 * **معتبر اعلام نمی‌شود**؛ مصرف‌کننده باید همان‌طور با آن رفتار کند که با
 * دادهٔ غایب.
 */
const UNIT_SCALES = [
  { unit: "ریال", divisor: 1 },
  { unit: "هزار ریال", divisor: 1e3 },
  { unit: "میلیون ریال", divisor: 1e6 },
];

/** واحد را از متنِ سربرگ می‌خواند. `null` یعنی سربرگ چیزی نگفته. */
export function unitFromHeader(tables) {
  const text = tables.flat(2).map((c) => String(c ?? "")).join(" ");
  const norm = text.replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/\s+/g, " ");
  // ترتیب مهم است: «میلیون ریال» باید پیش از «ریال» بررسی شود.
  if (/میلیون\s*ریال/.test(norm)) return "میلیون ریال";
  if (/هزار\s*ریال/.test(norm)) return "هزار ریال";
  // ⚠️ بدونِ `\b`: مرزِ کلمه در جاوااسکریپت ASCII-محور است و کنارِ حرفِ فارسی
  // اصلاً تطبیق نمی‌کند، پس `\bریال\b` هیچ‌وقت درست جواب نمی‌داد.
  // ترتیبِ بررسی (میلیون ← هزار ← ریال) تفکیک را تضمین می‌کند.
  if (/ریال/.test(norm)) return "ریال";
  return null;
}

/**
 * واحد را از سازگاریِ حسابیِ ردیف‌ها استنتاج می‌کند.
 *
 * فقط ردیف‌هایی که هر سه عدد را دارند شاهد به حساب می‌آیند. اگر هیچ مقیاسی
 * روی **همهٔ** شاهدها جواب ندهد، یا بیش از یکی جواب بدهد، نتیجه `null` است —
 * چون آن‌وقت داده دارد دو چیزِ متفاوت می‌گوید.
 */
export function unitFromArithmetic(products, tolerance = 0.05) {
  const witnesses = products.filter((p) => p.sales_qty && p.sales_rate && p.sales_amount);
  if (witnesses.length === 0) return null;

  const fits = UNIT_SCALES.filter(({ divisor }) =>
    witnesses.every((p) => {
      const calc = (p.sales_qty * p.sales_rate) / divisor;
      return Math.abs(calc - p.sales_amount) / Math.max(Math.abs(p.sales_amount), 1) <= tolerance;
    })
  );
  return fits.length === 1 ? fits[0].unit : null;
}

/**
 * واحدِ نهایی + پایهٔ اثباتش.
 *
 * `basis` عمداً برگردانده می‌شود تا بعداً بشود پرسید «این عدد را از کجا
 * فهمیدیم؟» — همان چیزی که بازبینی خواست ثبت شود.
 */
export function resolveAmountUnit(tables, products) {
  const header = unitFromHeader(tables);
  const inferred = unitFromArithmetic(products);

  // ⚠️ هر دو شاهد **جداگانه** برگردانده می‌شوند، نه فقط نتیجهٔ ترکیبشان.
  // سازگاریِ «مقدار × نرخ» یک شاهدِ **کمکی** است، نه اثباتِ مستقلِ واحد: اگر
  // ستونِ نرخ خودش مقیاسِ دیگری داشته باشد، همان رابطه با مقیاسِ غلط هم جور
  // درمی‌آید. پس نگه‌داشتنِ دو عدد جدا اجازه می‌دهد بعداً بشود پرسید کدام
  // شاهد چه گفت — به‌جای یک «واحد» که منشأش گم شده.
  const base = { header, inferred };

  if (header && inferred) {
    if (header === inferred) return { ...base, unit: header, basis: "header+arithmetic" };
    // تعارض: یکی غلط است و نمی‌دانیم کدام. انتخابِ یکی یعنی قطعیتِ کاذب.
    return { ...base, unit: null, basis: "conflict" };
  }
  // ⚠️ سربرگ تنها، «صریح» است ولی تأییدِ دوم ندارد؛ و حساب تنها، استنباط است.
  // هیچ‌کدام به‌تنهایی قطعی اعلام نمی‌شوند: `basis` این تفاوت را حمل می‌کند تا
  // مصرف‌کننده بتواند سخت‌گیرتر باشد.
  if (header) return { ...base, unit: header, basis: "header_only" };
  if (inferred) return { ...base, unit: inferred, basis: "arithmetic_only" };
  return { ...base, unit: null, basis: "unresolved" };
}

const compactProductColumns = ["تعداد تولید", "تعداد فروش", "نرخ فروش (ریال)", "مبلغ فروش (میلیون ریال)"].map(normLabel);

function compactProductLayout(groups, columns, periodEnd) {
  if (groups.length !== 5 || columns.length !== 14 || !periodEnd ||
      normLabel(groups[0]) !== "شرح" || normLabel(groups[4]) !== normLabel("وضعیت محصول-واحد") ||
      !normLabel(groups[1]).startsWith(normLabel("دوره یک ماهه منتهی به")) ||
      ![2, 3].every(index => normLabel(groups[index]).startsWith(normLabel("از ابتدای سال مالی تا تاریخ"))) ||
      jalaliStr(groups[1]) !== periodEnd || jalaliStr(groups[2]) !== periodEnd ||
      normLabel(columns[0]) !== normLabel("نام محصول") || normLabel(columns[1]) !== "واحد" ||
      !columns.slice(2).every((label, index) => normLabel(label) === compactProductColumns[index % 4])) return false;
  const prior = jalaliStr(groups[3]);
  return prior !== null && Number(prior.slice(0, 4)) + 1 === Number(periodEnd.slice(0, 4))
    && prior.slice(5, 7) === periodEnd.slice(5, 7);
}

function verifiedZeroProductSales(groups, columns, rows, periodEnd, compact, amountColumn, cumulativeColumn) {
  const month=groups[compact?1:4],cumulative=groups[compact?2:5];
  const amountLabel=normLabel("مبلغ فروش (میلیون ریال)");
  if (!periodEnd || !normLabel(month).startsWith(normLabel("دوره یک ماهه منتهی به")) ||
      !normLabel(cumulative).startsWith(normLabel("از ابتدای سال مالی تا تاریخ")) ||
      jalaliStr(month)!==periodEnd || jalaliStr(cumulative)!==periodEnd ||
      normLabel(columns[amountColumn])!==amountLabel || normLabel(columns[cumulativeColumn])!==amountLabel) return null;
  const details=rows.filter(row=>row[0]?.trim()&&!row[0].trim().endsWith(":"));
  const totals=details.filter(row=>["جمع","جمعکل"].includes(normLabel(row[0])));
  const unexplainedValues=rows.some(row=>{
    const label=row[0]?.trim();
    const value=cellNum(row[amountColumn]);
    return (!label||label.endsWith(":"))&&value!==null&&value!==0;
  });
  if (unexplainedValues||totals.length!==1||details.length<2||!details.every(row=>cellNum(row[amountColumn])===0)) return null;
  const fyAmount=cellNum(totals[0][cumulativeColumn]);
  return fyAmount===null||Number.isSafeInteger(fyAmount) ? {amount:0,cumulative:fyAmount} : null;
}

export function normalizeN30(tables, meta, onRejected) {
  const products = [];
  let supportedLayout = false;
  const skippedReasons = new Set(); // At most four fixed row-guard categories.
  let periodTotal = null;
  let fyCumulative = null;
  let quantitySource = null;
  // A claimed hash is not a byte witness. This optional internal candidate
  // path binds both the hash and the exact tables to the supplied archived bytes.
  // The current producer does not provide this hand-off; no runtime is enabled.
  const origin = meta.quantity_source;
  let byteBoundOrigin = false;
  try {
    byteBoundOrigin = origin?.htmlBytes instanceof Uint8Array && origin.htmlBytes.byteLength > 0
      && createHash("sha256").update(origin.htmlBytes).digest("hex") === origin.htmlSha256
      && JSON.stringify(parseHtmlTables(Buffer.from(origin.htmlBytes).toString("utf8"))) === JSON.stringify(tables);
  } catch { /* Missing/malformed proof leaves quantity provenance unknown. */ }

  // جدول محصول: سطری با «نام محصول» دارد و سطر قبلش بلوک «دوره یک ماهه».
  for (const [tableIndex, t] of tables.entries()) {
    const h1Idx = t.findIndex((r) => r.some((c) => normLabel(c) === normLabel("نام محصول")));
    if (h1Idx < 0) continue;
    const h0 = t[h1Idx - 1] ?? [];
    if (!h0.some((c) => c.includes("دوره یک ماهه") || c.includes("دوره یکماهه") || c.includes("ماهه منتهی"))) continue;
    if (meta.period_end && h0.some(c => normLabel(c).startsWith(normLabel("دوره یک ماهه منتهی به")) &&
        jalaliStr(c) && jalaliStr(c) !== meta.period_end)) {
      return notifyAdmissionRejection(onRejected, "ن-۳۰", "period_unverified");
    }
    supportedLayout = true;

    const compact = compactProductLayout(h0, t[h1Idx], meta.period_end);
    // بلوک‌بندی قالب کامل ن-۳۰ (۲۶ ستون):
    //   2..5 تجمعی گزارش قبل | 6..8 اصلاحات | 9..12 تجمعی اصلاح‌شده
    //   13..16 دورهٔ یک‌ماههٔ جاری | 17..20 تجمعی تا پایان ماه جاری | 21..24 تجمعی سال قبل
    // The compact layout starts directly with the current month and the fiscal
    // cumulative; the optional final cell is product status, not a value.
    const minimumColumns = compact ? 14 : 24;
    const M = compact ? { prod: 2, qty: 3, rate: 4, amount: 5 } : { prod: 13, qty: 14, rate: 15, amount: 16 };
    const C = { amount: compact ? 9 : 20 };
    if (compact) {
      const totals = t.slice(h1Idx + 1).filter(row => normLabel(row[0]) === "جمع");
      if (totals.length !== 1 || ![cellNum(totals[0][M.amount]), cellNum(totals[0][C.amount])].every(Number.isSafeInteger)) {
        skippedReasons.add("missing_sales");
        continue;
      }
    }

    // Optional internal hand-off only. The current downloader does not yet
    // supply byte-bound origin metadata; absence must not certify a new unit.
    const monthlyHeader = h0.find(c => c.includes("دوره یک ماهه") || c.includes("دوره یکماهه"));
    const source = byteBoundOrigin && origin?.version === 1 && typeof origin.sourceId === "string" && origin.sourceId.length > 0
      && origin.sourceId.trim() === origin.sourceId && origin.sourceId.length <= 4096
      && typeof origin.htmlSha256 === "string" && /^[a-f0-9]{64}$/.test(origin.htmlSha256)
      && typeof origin.symbol === "string" && origin.symbol.trim().length > 0 && origin.symbol.trim() === origin.symbol
      && typeof origin.periodEnd === "string" && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(origin.periodEnd)
      && origin.symbol === meta.symbol && origin.periodEnd === meta.period_end && jalaliStr(monthlyHeader) === meta.period_end
      && normLabel(t[h1Idx][1]) === normLabel("واحد")
      && normLabel(t[h1Idx][M.prod]).includes("تولید")
      && ["تعدادفروش", "مقدارفروش", "مقدار"].includes(normLabel(t[h1Idx][M.qty]))
      ? { version: 1, sourceId: origin.sourceId, htmlSha256: origin.htmlSha256, symbol: meta.symbol, periodEnd: meta.period_end,
        tableIndex, headerRowIndex: h1Idx, unitColumn: 1, productionColumn: M.prod, salesColumn: M.qty,
        unitHeader: "واحد", productionHeader: t[h1Idx][M.prod].trim(), salesHeader: t[h1Idx][M.qty].trim(), rows: [] } : null;

    let cumTotal = null;
    let sectionMarket = "نامشخص";
    const observations=t.slice(h1Idx+1);
    for (const [offset, row] of observations.entries()) {
      const name = (row[0] || "").trim();
      if (!name) continue;
      if (name.endsWith(":")) {
        const section = normLabel(name.slice(0, -1));
        sectionMarket = section === normLabel("فروش داخلی") ? "داخلی"
          : section === normLabel("فروش صادراتی") ? "صادراتی"
          : section === normLabel("درآمد ارائه خدمات") ? "خدمات" : "نامشخص";
        continue;
      }
      if (row.length < minimumColumns) {
        if (source && !name.includes("جمع")) source.rows.push({ rowIndex: h1Idx + 1 + offset, admitted: false,
          productName: name, market: sectionMarket, rawUnit: row[1]?.trim() || "",
          productionQty: cellNum(row[M.prod]), salesQty: cellNum(row[M.qty]) });
        skippedReasons.add("short_rows"); continue;
      } // سطرهای بخشی کوتاه‌ترند
      if (name.includes("جمع")) {
        if (compact && normLabel(name) !== "جمع") continue;
        const vM = cellNum(row[M.amount]);
        const vC = cellNum(row[C.amount]);
        // «جمع کل» آخرین ردیف جمع است — مقدار آخر برنده می‌شود.
        if (vM !== null) periodTotal = vM;
        if (vC !== null) cumTotal = vC;
        continue;
      }
      const qty = cellNum(row[M.qty]);
      const amount = cellNum(row[M.amount]);
      const rate = cellNum(row[M.rate]);
      const observation = source ? { rowIndex: h1Idx + 1 + offset, admitted: false, productName: name, market: sectionMarket,
        rawUnit: row[1]?.trim() || "", productionQty: cellNum(row[M.prod]), salesQty: qty } : null;
      if (observation) source.rows.push(observation);
      if (qty === null && amount === null) { skippedReasons.add("missing_sales"); continue; }
      if ((qty === 0 || qty === null) && (amount === 0 || amount === null)) { skippedReasons.add("zero_sales_only"); continue; } // بدون فروش در ماه
      // اعتبارسنجی مبلغ ≈ فروش×نرخ÷10^6 (مبلغ به میلیون ریال است).
      if (qty && rate && amount) {
        const calc = (qty * rate) / 1e6;
        if (calc > 0 && Math.abs(calc - amount) / Math.max(amount, 1) > 0.05) { skippedReasons.add("arithmetic_mismatch"); continue; } // ستون اشتباه — رد
      }
      const product = {
        product_name: name,
        market: sectionMarket,
        market_basis: sectionMarket === "نامشخص" ? "unknown" : "section_header",
        qty_unit: normLabel(row[1]) === normLabel("هزار تن") ? "هزار تن" : (row[1]?.trim() || null),
        production_qty: cellNum(row[M.prod]),
        sales_qty: qty,
        sales_rate: rate,
        sales_amount: amount,
      };
      if (source) {
        const rowIndex = h1Idx + 1 + offset;
        observation.admitted = true;
        product.quantity_witness = { sourceId: source.sourceId, htmlSha256: source.htmlSha256, periodEnd: source.periodEnd,
          tableIndex, rowIndex, unitColumn: 1 };
      }
      products.push(product);
    }
    if (cumTotal !== null) fyCumulative = cumTotal;
    if (products.length) { quantitySource = source; break; } // فقط جدول محصول اصلی
    const zero=verifiedZeroProductSales(h0,t[h1Idx],observations,meta.period_end,compact,M.amount,C.amount);
    if (zero) return {...sectorMonthlyData(meta,"sales",zero),period_months:1,sales_zero_reported:true};
  }

  if (products.length === 0) return notifyAdmissionRejection(onRejected, "ن-۳۰",
    !supportedLayout ? "unsupported_layout" : skippedReasons.size > 1 ? "mixed_rows" : [...skippedReasons][0] ?? "no_product_rows");
  const unitInfo = resolveAmountUnit(tables, products);
  if (periodTotal === null) {
    periodTotal = products.reduce((s, p) => s + (p.sales_amount ?? 0), 0);
  }

  const fyMatch = meta.period_end?.match(/^(\d{4})/);
  return {
    symbol: meta.symbol,
    report_kind: "ن-۳۰",
    period_end: meta.period_end,
    fiscal_year: fyMatch ? Number(fyMatch[1]) : 0,
    products,
    period_total_amount: periodTotal,
    // ⚠️ وقتی ستونِ تجمعی در گزارش نبود، **جای خالی می‌ماند**.
    // نسخهٔ قبل اینجا `?? periodTotal` داشت، یعنی مبلغِ یک ماه را به‌عنوان
    // تجمعیِ سال گزارش می‌کرد. آن عدد در هیچ گزارشی وجود نداشت و برای
    // شرکتی در ماه دوازدهم، یک‌دوازدهمِ واقعیت را «تجمعی» نشان می‌داد.
    fy_cumulative_amount: fyCumulative,
    // ── واحدها: سه چیزِ متفاوت که نباید با هم قاطی شوند ─────────────────
    // `unit`            واحدِ **مبلغ** (میلیون ریال / هزار ریال / ریال)
    // `qty_unit`        واحدِ **مقدارِ کالا** — کدال آن را در ستونِ جدا می‌دهد
    //                   از ستون همان ردیف؛ پذیرش واحد جدید نیازمند شاهد جداست.
    // `sales_rate`      نرخِ فروش، در خودِ هر محصول.
    //
    // `unit` از خودِ گزارش استخراج می‌شود، نه از عادت. `null` یعنی قابلِ اثبات
    // نبود؛ آن ردیف معتبر اعلام نمی‌شود.
    unit: unitInfo.unit,
    unit_basis: unitInfo.basis,
    unit_header: unitInfo.header,
    unit_inferred: unitInfo.inferred,
    // ⚠️ صریح `null` است، نه غایب: «نمی‌دانیم» با «ندارد» فرق دارد و
    // خالی‌گذاشتنِ کلید، بعداً به «فرض کن دانه» تفسیر می‌شود.
    qty_unit: products[0].qty_unit && products.every(p => p.qty_unit === products[0].qty_unit) ? products[0].qty_unit : null,
    quantity_source: quantitySource,
    // ن-۳۰ گزارش ماهانه است — دورهٔ مقایسه تعریفاً یک ماه.
    period_months: 1,
  };
}

/* ── دریافت از BrsApi و کدال ────────────────────────────────────────────────── */

/**
 * درگاه‌های بودجه — یک‌بار در بوت از `server.mjs` ست می‌شوند.
 *
 * این ماژول فراخوانِ داخلیِ زیاد دارد؛ عبور دادنِ `client` از همهٔ آنها فقط
 * نویز اضافه می‌کرد. یک نقطهٔ تزریقِ ماژولی همان کار را می‌کند و تست هم
 * می‌تواند مستقیم ست‌اش کند.
 */
let budgetPorts = { client: null, countLegacy: null };
export function setCodalBudgetPorts(ports) {
  budgetPorts = { client: ports?.client ?? null, countLegacy: ports?.countLegacy ?? null };
}
export function codalBudgetPorts() { return budgetPorts; }

// Opt-in direct official search. No fallback to the metered provider on failure.
// Lazy construction keeps existing parser-only/offline callers independent.
let officialAnnouncements;
async function readOfficialAnnouncements(params) {
  officialAnnouncements ??= import('./codal-direct.mjs').then(m => m.createOfficialAnnouncements({
    fetchImpl: (...args) => fetch(...args),
  }));
  return (await officialAnnouncements)(params);
}

export function fetchOfficialMonthlyPage(page,date_start) {
  return readOfficialAnnouncements({category:3,page,date_start});
}

async function fetchAnnouncements(symbol, category) {
  if (process.env.CODAL_ANNOUNCEMENT_SOURCE === 'official') return readOfficialAnnouncements({ l18: symbol, category });
  // only_subsidiaries=false: گزارش شرکت‌های زیرمجموعه (مثل «بهساز مشارکت‌های ملت») قاطی نشود.
  const qs = new URLSearchParams({
    key: BRSAPI_KEY, l18: symbol, category: String(category), page: "1",
    only_main_company: "true", only_subsidiaries: "false",
  });
  const { client, countLegacy } = budgetPorts;
  let json;
  if (client) {
    json = await client.request({
      endpoint: "Codal/Announcement.php",
      params: {
        l18: symbol, category: String(category), page: "1",
        only_main_company: "true", only_subsidiaries: "false",
      },
      producer: "codal-list", priority: "background",
      budgetClass: "standard",
      dedupeTtlMs: 300_000, timeoutMs: 20_000,
    });
  } else {
    if (countLegacy) await countLegacy("codal-list", "standard");
    const res = await fetch(`${BRSAPI_BASE}/Codal/Announcement.php?${qs}`, {
      headers: HDRS, signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw Object.assign(new Error(`announcement HTTP ${res.status}`), { status: res.status });
    json = await res.json();
  }
  return announcementRows(json);
}

export function readV2AnnouncementPage(result, page) {
  if (result?.successful !== true || result.code_http !== 200) {
    throw Object.assign(new Error("Codal V2 rejected announcement request"), {
      status: result?.code_http, noRetry: true,
    });
  }
  if (result.page !== page || !Array.isArray(result.data) ||
      !Number.isInteger(result.count_page) || result.count_page < 0 ||
      !Number.isInteger(result.count_announcement) || result.count_announcement < 0 ||
      (!result.data.length && result.count_announcement > 0 && page <= result.count_page)) {
    throw Object.assign(new Error("Codal V2 inconsistent page"), { name: "AnnouncementSchemaError" });
  }
  return announcementRows({ announcement: result.data }).map(row => {
    const announcement = { ...row };
    for (const key of ["date_send", "date_publish"]) {
      if (typeof row[key] === "string" && /^1[34]\d{2}-\d{2}-\d{2}$/.test(row[key])) {
        announcement[key] = row[key].replaceAll("-", "/");
      }
    }
    return announcement;
  });
}

function announcementRows(json) {
  if (!Array.isArray(json?.announcement) || json.announcement.some(a =>
      !a || typeof a !== "object" || Array.isArray(a) || typeof a.link !== "string" || !a.link.trim())) {
    const error = new Error("announcement invalid schema");
    error.name = "AnnouncementSchemaError";
    throw error;
  }
  return json.announcement;
}

async function downloadExcelHtml(url, onBody) {
  codalAccess.check();
  // excel.codal.ir کُند است و گاه بار اول timeout می‌دهد — تا ۳ تلاش با مهلت فزاینده.
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": BROWSER_UA, Accept: "*/*" },
        signal: AbortSignal.timeout(30000 * attempt),
      });
      if (!res.ok) throw new Error(`excel HTTP ${res.status}`);
      if (!onBody) {
        const html = await res.text();
        codalAccess.inspect(html);
        return html;
      }
      const htmlBytes = new Uint8Array(await res.arrayBuffer());
      const html = new TextDecoder().decode(htmlBytes);
      codalAccess.inspect(html);
      onBody?.({ htmlBytes, sourceRef: url, responseUrl: res.url });
      return html;
    } catch (e) {
      if (isBrsLocalDeferral(e) || isCodalSourceDeferred(e)) throw e;
      const documentError = codalAccess.documentError(e);
      if (documentError !== e) throw documentError;
      lastErr = e;
      if (attempt < 3) await sleep(3000 * attempt);
    }
  }
  throw lastErr;
}

/* ── Supabase: dedup و درج ──────────────────────────────────────────────────── */

const SB_HDRS = () => ({
  "Content-Type": "application/json",
  apikey: SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
});

/** نسخهٔ پارسر — با هر بازنویسی منطق پارس، زیاد کنید تا ردیف‌های نسخهٔ قدیم
 * (که در جدول append-only قابل حذف/ویرایش نیستند) دوباره پردازش شوند.
 * ردیف جدید با source_url پسونددار (#pv2) درج می‌شود و لایهٔ خواندن باید
 * بالاترین parser_version برای هر اطلاعیه را بخواند (raw.parser_version). */
export const PARSER_VERSION = 2;
export const MONTHLY_PERIOD_REPAIR_VERSION = 3;

/** کلید درج برای نسخهٔ فعلی پارسر — نسخهٔ ۱ بدون پسوند بود. */
const versionedUrl = (link, version = PARSER_VERSION) => version === 1 ? link : `${link}#pv${version}`;

/** source_urlهای موجود برای نماد — تا اطلاعیهٔ تکراری دوباره دانلود نشود.
 * فقط ردیف‌های نسخهٔ فعلی ملاک‌اند (پسوند #pv جدا می‌شود). */
export async function storedReportInventory(symbol, reviewUnits = false) {
  const select = reviewUnits ? "source_url,report_kind,unit:data->>unit,period:data->>period_end,amount:data->period_total_amount" : "source_url";
  const qs = new URLSearchParams({ select, symbol: `eq.${symbol}`, data: "not.is.null", limit: "500" });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/codal_reports?${qs}`, {
    headers: SB_HDRS(), signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`existing HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.some(r => !r || (r.source_url != null && typeof r.source_url !== "string"))) {
    throw new Error("existing reports invalid schema");
  }
  const cur = new Set();
  const repairs = new Map();
  const newer = new Set();
  for (const r of rows) {
    if (!r.source_url) continue; // legacy metadata-only rows may have no source_url
    const m = String(r.source_url || "").match(/^(.*?)#pv(\d+)$/);
    const [base, ver] = m ? [m[1], Number(m[2])] : [r.source_url, 1];
    if (ver >= PARSER_VERSION) cur.add(base);
    if (ver >= MONTHLY_PERIOD_REPAIR_VERSION) newer.add(base);
    if (reviewUnits && ver === PARSER_VERSION && r.report_kind === "ن-۳۰" && !r.unit &&
        typeof r.period === "string" && Number.isSafeInteger(r.amount) && r.amount >= 0) {
      repairs.set(base, { period: r.period, amount: r.amount });
    }
  }
  for (const link of newer) repairs.delete(link);
  return { known: cur, repairs };
}

async function existingUrls(symbol) {
  return (await storedReportInventory(symbol)).known;
}

// A zero insert count is a duplicate, not proof that parsed data was persisted.
// Confirm the exact versioned identity; a same-URL metadata-only row is a failure.
async function confirmStoredReport(row) {
  try {
    const qs = new URLSearchParams({
      select: "source_url,symbol,data", source_url: `eq.${row.source_url}`,
      symbol: `eq.${row.symbol}`, data: "not.is.null", limit: "1",
    });
    const res = await fetch(`${SUPABASE_URL}/rest/v1/codal_reports?${qs}`, {
      headers: SB_HDRS(), signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`confirmation HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.source_url !== row.source_url ||
        rows[0]?.symbol !== row.symbol || rows[0]?.data == null) {
      throw new Error("exact stored report with non-null data not found");
    }
  } catch (e) {
    const error = new Error(`report persistence unconfirmed: ${e?.message ?? e}`);
    error.name = "ReportPersistenceError";
    throw error;
  }
}

async function insertReport(row) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/codal_reports?on_conflict=source_url&select=source_url`, {
    method: "POST",
    headers: { ...SB_HDRS(), Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify([row]),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`insert HTTP ${res.status} ${t.slice(0, 120)}`);
  }
  const inserted = await res.json();
  if (!Array.isArray(inserted) || inserted.length > 1 ||
      inserted.some(r => !r || r.source_url !== row.source_url)) {
    throw new Error("report insert invalid schema");
  }
  if (inserted.length === 0) await confirmStoredReport(row);
  return inserted.length;
}

/* ── طبقه‌بندی اطلاعیه ──────────────────────────────────────────────────────── */

function classify(a) {
  const title = a.title || "";
  const code = typeof a.code === "string" ? faToEnDigits(a.code).trim() : "";
  // Explicit report codes take precedence; title fallback is only for missing codes.
  if (code && code !== "ن-30" && code !== "ن-10") return null;
  if (code === "ن-30" || (!code && title.includes("گزارش فعالیت ماهانه"))) return "ن-۳۰";
  const isFs = code === "ن-10"
    || title.includes("صورت‌های مالی") || title.includes("صورتهای مالی") || title.includes("صورت های مالی");
  if (!isFs) return null;
  // فقط گزارش خود شرکت اصلی (نه پرتفوی زیرمجموعه و نه تلفیقیِ جدا از اصلی — تلفیقی همراه اصلی در همان اکسل است).
  if (title.includes("پورتفوی")) return null;
  return "ن-۱۰";
}

function metaFrom(a, kind) {
  const title = a.title || "";
  const period_end = jalaliStr(a.date_title) || jalaliStr(title);
  let period_months = 12;
  const pm = faToEnDigits(title).match(/(?:دوره\s*)?(\d{1,2})\s*ماهه/);
  if (pm) period_months = Number(pm[1]);
  else if (kind === "ن-۳۰") period_months = 1;
  return {
    symbol: a.l18,
    company_name: a.l30 || a.l18,
    period_end,
    period_months,
    audited: title.includes("حسابرسی شده"),
  };
}

/* ── Job اصلی ───────────────────────────────────────────────────────────────── */

/* ── پل موتور v3 (codal-engine.mjs) ───────────────────────────────────────────────
 * موتور کشف سراسری به همین کمکی‌های آزموده تکیه می‌کند تا منطق پارس/درج
 * فقط یک‌جا بماند. */
export const codalEnv = { BRSAPI_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY };
export const faToEn = faToEnDigits;
// تبدیل تاریخ جلالی → میلادی — بک‌فیل کندل (M8-الف) هم به همین نیاز دارد (تاریخ Candlestick.php جلالی است).
export const jalaliYmdToGregorian = jalaliToGregorian;
export const jalaliTextToIso = jalaliStr;
export const classifyAnnouncement = classify;
export const metaFromAnnouncement = metaFrom;
export const existingUrlsFor = existingUrls;

/** دریافت یک صفحهٔ اطلاعیه — بدون l18، فید سراسری کل بازار را می‌دهد
 * (جدیدترین‌ها اول، ۲۰تایی). موتور v3 برای واترمارک فید و بک‌فیل نمادی
 * از همین استفاده می‌کند. */
export async function fetchAnnouncementsPage({ l18, category, page = 1, date_start, purpose = "archive" } = {}) {
  if (!["current", "archive"].includes(purpose)) throw new Error("invalid announcement purpose");
  // Current discovery must not stop with historical backfill. Reuse the existing
  // standard allocation; never promote it to critical or change any ceiling.
  const allocation = purpose === "current"
    ? { producer: "codal-list", budgetClass: "standard" }
    : { producer: "codal-archive", budgetClass: "bulk" };
  if (process.env.CODAL_ANNOUNCEMENT_SOURCE === 'official') return readOfficialAnnouncements({ l18, category, page, date_start });
  // V2 does not document legacy category or subsidiary filters. Migrate only
  // unfiltered current discovery; a filtered archive has different semantics.
  if (process.env.CODAL_CURRENT_FEED_V2 === "true" && purpose === "current" &&
      !category && !l18 && !date_start) {
    if (!budgetPorts.client) {
      if (!budgetPorts.countLegacy) throw Object.assign(new Error("Codal V2 requires metered transport"), { noRetry: true });
      await budgetPorts.countLegacy(allocation.producer, allocation.budgetClass);
      const query = new URLSearchParams({ key: BRSAPI_KEY, page: String(page) });
      const response = await fetch(`${BRSAPI_BASE}/Codal/v2/Announcement.php?${query}`, {
        headers: HDRS, signal: AbortSignal.timeout(25000), redirect: "error",
      });
      if (!response.ok) throw Object.assign(new Error(`Codal V2 HTTP ${response.status}`), { status: response.status, noRetry: true });
      return readV2AnnouncementPage(await response.json(), page);
    }
    const result = await budgetPorts.client.request({
      endpoint: "Codal/v2/Announcement.php", params: { page: String(page) },
      ...allocation, priority: "background", dedupeTtlMs: 300_000, timeoutMs: 25_000,
    });
    return readV2AnnouncementPage(result, page);
  }
  const qs = new URLSearchParams({
    key: BRSAPI_KEY, page: String(page),
    only_main_company: "true", only_subsidiaries: "false",
  });
  if (l18) qs.set("l18", l18);
  if (category) qs.set("category", String(category));
  if (date_start) qs.set("date_start", String(date_start)); // جلالی YYYY/MM/DD — مرز آرشیو (T4)
  const { client, countLegacy } = budgetPorts;
  let json;
  if (client) {
    const params = { page: String(page), only_main_company: "true", only_subsidiaries: "false" };
    if (l18) params.l18 = l18;
    if (category) params.category = String(category);
    if (date_start) params.date_start = String(date_start);
    json = await client.request({
      endpoint: "Codal/Announcement.php", params,
      ...allocation, priority: "background",
      dedupeTtlMs: 300_000, timeoutMs: 25_000,
    });
  } else {
    if (countLegacy) {
      if (purpose === "current") await countLegacy("codal-list", "standard");
      else await countLegacy("codal-archive", "bulk");
    }
    const res = await fetch(`${BRSAPI_BASE}/Codal/Announcement.php?${qs}`, {
      headers: HDRS, signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw Object.assign(new Error(`announcement HTTP ${res.status}`), { status: res.status });
    json = await res.json();
  }
  return announcementRows(json);
}

// Only an unchanged object returned by this producer can carry a capture receipt
// into the existing insert path. A copied or caller-authored hash is not a receipt.
/** @type {WeakMap<object, {dataJson: string, receipt: import('../lib/core/monthly-quantity').MonthlyQuantityCaptureReceipt}>} */
const monthlyQuantityCaptures = new WeakMap();
const industrialMonthlyDecisions = new WeakMap();

function sameQuantityResponseSource(sourceRef, responseUrl) {
  try {
    const requested = new URL(sourceRef), received = new URL(responseUrl);
    return typeof sourceRef === "string" && sourceRef.trim() === sourceRef
      && requested.protocol === "https:" && requested.hostname === "excel.codal.ir"
      && !requested.username && !requested.password && !requested.hash
      && /^\/service\/Excel\/GetAll\/[^/]+\/0$/.test(requested.pathname)
      && received.href === requested.href;
  } catch { return false; }
}

/** Identify the verified monthly workbook families by the linked Codal report. */
export function monthlyWorkbookType(a) {
  const direct = monthlyDecisionTypeWithoutWorkbook(a?.link, a?.link_excel);
  if (direct !== null) return direct;
  try {
    const report = new URL(a.link);
    const serials = report.searchParams.getAll("LetterSerial");
    const workbook = new URL(a.link_excel);
    if (report.protocol !== "https:" || !["codal.ir", "www.codal.ir"].includes(report.hostname)
        || report.username || report.password || report.port || report.hash
        || report.pathname !== "/Reports/Decision.aspx" || report.searchParams.get("let") !== "58"
        || serials.length !== 1 || !serials[0] || !sameQuantityResponseSource(a.link_excel, a.link_excel)
        || workbook.search || decodeURIComponent(workbook.pathname.split("/")[4]) !== serials[0]) return null;
    return report.searchParams.get("rt");
  } catch { /* Invalid publisher identity. */ }
  return null;
}

export function isIndustrialMonthlyWorkbook(a) {
  return monthlyWorkbookType(a)==="0";
}

export function monthlySectorProfile(a) {
  switch (monthlyWorkbookType(a)) {
    case "1": return "real_estate_recognized_income";
    case "3": return "bank_reported_income";
    case "4": return "leasing_reported_income";
    case "5": return "service_recognized_income";
    case "6": return "issued_premium";
    case "8": return "agriculture_operating_income";
    case "9": return "financing_service_income";
    default: return null;
  }
}

const bankIncomeRows = [
  "درآمد تسهیلات اعطایی", "درآمد سپرده گذاری", "درآمد اوراق بدهی", "درآمد سرمایه گذاری ها", "درامد کارمزد",
].map(normLabel);

function readBankMonthly(rows, periodEnd) {
  const [header, ...items] = rows;
  if (header.length !== 6 || normLabel(header[0]) !== "شرح"
      || !normLabel(header[4]).startsWith(normLabel("درآمد محقق شده طی دوره یک ماهه منتهی به"))
      || !normLabel(header[5]).startsWith(normLabel("جمع درآمد محقق شده از ابتدای سال مالی تا پایان"))
      || jalaliStr(header[4]) !== periodEnd || jalaliStr(header[5]) !== periodEnd) return null;
  const entries = items.filter(row => !normLabel(row[0]).startsWith(normLabel("سرفصل های مندرج در جدول فوق الذکر")));
  if (entries.length !== bankIncomeRows.length
      || new Set(entries.map(row => normLabel(row[0]))).size !== bankIncomeRows.length) return null;
  let amount = 0;
  let cumulative = 0;
  for (const row of entries) {
    if (row.length !== 6 || !bankIncomeRows.includes(normLabel(row[0]))) return null;
    const [adjusted, month, year] = row.slice(3, 6).map(cellNum);
    if (![adjusted, month, year].every(Number.isSafeInteger)
        || Math.abs(adjusted + month - year) > 1) return null;
    amount += month;
    cumulative += year;
  }
  return { amount, cumulative };
}

function readInsuranceMonthly(rows, periodEnd) {
  const [header, groups, units, ...items] = rows;
  const premium = normLabel("حق بیمه صادره (شامل قبولی اتکایی)");
  const claims = normLabel("خسارت پرداختی");
  const unit = normLabel("مبلغ (میلیون ریال)");
  if (header.length !== 6 || normLabel(header[0]) !== "شرح"
      || !normLabel(header[4]).startsWith(normLabel("دوره یک ماهه منتهی به"))
      || !normLabel(header[5]).startsWith(normLabel("از ابتدای سال مالی تا پایان"))
      || jalaliStr(header[4]) !== periodEnd || jalaliStr(header[5]) !== periodEnd
      || groups?.length !== 10 || !groups.every((label, i) => normLabel(label) === (i % 2 === 0 ? premium : claims))
      || units?.length !== 19 || normLabel(units[0]) !== normLabel("رشته بیمه ای")
      || ![11, 13, 15, 17].every(i => normLabel(units[i]) === unit)) return null;
  const total = items.at(-1);
  if (normLabel(total?.[0]) !== "جمع" || total.length !== 19 || items.length < 2) return null;
  const details = items.slice(0, -1);
  if (details.some(row => !row[0] || row.length !== 19)
      || new Set(details.map(row => normLabel(row[0]))).size !== details.length) return null;
  for (const column of [11, 13, 15, 17]) {
    const values = details.map(row => cellNum(row[column]));
    const declared = cellNum(total[column]);
    if (!Number.isSafeInteger(declared) || !values.every(Number.isSafeInteger)
        || Math.abs(values.reduce((sum, value) => sum + value, 0) - declared) > 1) return null;
  }
  return { amount: cellNum(total[11]), cumulative: cellNum(total[15]) };
}

function readIncomeTotal(rows, width, firstAmountColumn) {
  const total = rows.at(-1);
  if (rows.length < 2 || normLabel(total?.[0]) !== "جمع" ||
      rows.some(row => row.length !== width || !normLabel(row[0]))) return null;
  const totals = total.slice(firstAmountColumn, firstAmountColumn + 5).map(cellNum);
  if (!totals.every(Number.isSafeInteger)) return null;
  const sums = [0, 0, 0, 0, 0];
  for (const row of rows.slice(0, -1)) {
    if (normLabel(row[0]) === "جمع") return null;
    const amounts = row.slice(firstAmountColumn, firstAmountColumn + 5).map(cellNum);
    if (!amounts.every(Number.isSafeInteger) ||
        Math.abs(amounts[0] + amounts[1] - amounts[2]) > 1 ||
        Math.abs(amounts[2] + amounts[3] - amounts[4]) > 1) return null;
    for (const [index, amount] of amounts.entries()) sums[index] += amount;
  }
  if (sums.some((sum, index) => !Number.isSafeInteger(sum) || Math.abs(sum - totals[index]) > 1) ||
      Math.abs(totals[0] + totals[1] - totals[2]) > 1 ||
      Math.abs(totals[2] + totals[3] - totals[4]) > 1) return null;
  return { amount: totals[3], cumulative: totals[4] };
}

function readServiceMonthly(rows, periodEnd) {
  const [groups, header, ...items] = rows;
  // Both spellings occur in the publisher's service column captions.
  const incomeLabel = label => normLabel(label).replace("شناساسی", "شناسایی");
  if (groups.length !== 4 || header?.length !== 8 ||
      normLabel(groups[0]) !== normLabel("شرح خدمات یا فروش") ||
      normLabel(groups[2]) !== normLabel("درآمد شناسایی شده") ||
      normLabel(header[0]) !== normLabel("تاریخ عقد قرارداد") ||
      normLabel(header[3]) !== "اصلاحات" ||
      !incomeLabel(header[5]).startsWith(normLabel("درآمد شناسایی شده طی دوره یک ماهه منتهی به")) ||
      !incomeLabel(header[6]).startsWith(normLabel("درآمد شناسایی شده از اول سال مالی تا پایان دوره مالی منتهی به")) ||
      jalaliStr(header[5]) !== periodEnd || jalaliStr(header[6]) !== periodEnd) return null;
  return readIncomeTotal(items, 10, 3);
}

function readLeasingMonthly(rows, periodEnd) {
  const [header, ...items] = rows;
  if (header.length !== 6 || normLabel(header[0]) !== "شرح" || normLabel(header[2]) !== "اصلاحات" ||
      !normLabel(header[4]).startsWith(normLabel("درآمد محقق شده طی دوره یک ماهه منتهی به")) ||
      !normLabel(header[5]).startsWith(normLabel("جمع درآمد محقق شده از ابتدای سال مالی تا پایان")) ||
      jalaliStr(header[4]) !== periodEnd || jalaliStr(header[5]) !== periodEnd) return null;
  const labels = items.map(row => normLabel(row[0]));
  if (!labels.includes(normLabel("سود اقساط مربوط به قراردادهای سال جاری")) ||
      !labels.includes(normLabel("سایر درآمد حاصل از عملیات لیزینگ"))) return null;
  return readIncomeTotal(items, 6, 1);
}

function readRealEstateMonthly(rows, periodEnd) {
  const [header, ...items] = rows;
  const width = header.length;
  const stride = width === 12 ? 2 : 1;
  const columns = header.filter((_, index) => index % stride === 0);
  const month = columns.length - 2;
  if (![3, 6, 12].includes(width) || normLabel(columns[0]) !== "شرح" ||
      !normLabel(columns[month]).startsWith(normLabel("درآمد محقق شده طی دوره یک ماهه منتهی به")) ||
      !normLabel(columns[month + 1]).startsWith(normLabel("جمع درآمد محقق شده از ابتدای سال مالی تا")) ||
      jalaliStr(columns[month]) !== periodEnd || jalaliStr(columns[month + 1]) !== periodEnd ||
      items.length < 2 || items.some(row => row.length !== width || !normLabel(row[0]))) return null;
  const total = items.at(-1);
  const labels = items.slice(0, -1).map(row => normLabel(row[0]));
  if (normLabel(total[0]) !== "جمع" || labels.includes("جمع") ||
      !labels.includes(normLabel("فروش واحد های ساختمانی آماده فروش")) ||
      !labels.includes(normLabel("فروش واحد های ساختمانی در جریان ساخت"))) return null;
  if (width === 6) return readIncomeTotal(items, 6, 1);
  if (width === 12) {
    // The official export can render each column twice. Use only the totals
    // agreed by both columns and independently reconciled by a complete view.
    if (columns.some((label, index) => normLabel(label) !== normLabel(header[2 * index + 1])) ||
        items.some(row => normLabel(row[0]) !== normLabel(row[1])) ||
        cellNum(total[8]) !== cellNum(total[9]) || cellNum(total[10]) !== cellNum(total[11])) return null;
    for (const lane of [0, 1]) {
      const view = items.map(row => row.filter((_, index) => index % 2 === lane));
      const verified = readIncomeTotal(view, 6, 1);
      if (verified) return verified;
    }
    return null;
  }
  for (const column of [1, 2]) {
    const figures = items.slice(0, -1).map(row => cellNum(row[column]));
    const declared = cellNum(total[column]);
    if (!figures.every(Number.isSafeInteger) || !Number.isSafeInteger(declared) ||
        Math.abs(figures.reduce((sum, amount) => sum + amount, 0) - declared) > 1) return null;
  }
  return { amount: cellNum(total[1]), cumulative: cellNum(total[2]) };
}

const monthlySectorReaders = new Map([
  ["bank_reported_income", readBankMonthly],
  ["issued_premium", readInsuranceMonthly],
  ["service_recognized_income", readServiceMonthly],
  ["leasing_reported_income", readLeasingMonthly],
  ["real_estate_recognized_income", readRealEstateMonthly],
]);

export function normalizeSectorN30(html, meta, profile) {
  if (meta.period_months !== 1 || !meta.period_end || !meta.symbol) return null;
  const read = monthlySectorReaders.get(profile);
  if (!read) return null;
  const candidates = [];
  const millionRialCaptions = ["کلیه مبالغ به میلیون ریال است", "کلیه مبالغ درج شده به میلیون ریال می باشد"].map(normLabel);
  const withLocalUnit = /<div\b[^>]*>\s*(کل[یي]ه مبالغ[^<]{1,90})<\/div>\s*<app-table\b[^>]*>([\s\S]*?)<\/app-table>/gi;
  for (const match of html.matchAll(withLocalUnit)) {
    const unit = normLabel(match[1]).replace(/\.$/, "");
    if (!millionRialCaptions.includes(unit)) continue;
    const tables = parseHtmlTables(match[2]);
    if (tables.length !== 1) continue;
    const result = read(tables[0], meta.period_end);
    if (result && Number.isSafeInteger(result.amount) && Number.isSafeInteger(result.cumulative)) candidates.push(result);
  }
  if (candidates.length !== 1) return null;
  return sectorMonthlyData(meta, profile, candidates[0]);
}

function sectorMonthlyData(meta, profile, total) {
  return {
    symbol: meta.symbol, report_kind: "ن-۳۰", period_end: meta.period_end,
    fiscal_year: Number(meta.period_end.slice(0, 4)), monthly_measure: profile,
    period_total_amount: total.amount, fy_cumulative_amount: total.cumulative,
    products: [], unit: "میلیون ریال", unit_basis: "header_only", unit_header: "میلیون ریال", unit_inferred: null,
    qty_unit: null,
  };
}

function gridRows(table, width) {
  if (!Array.isArray(table.cells) || table.cells.length > 4000) return null;
  const grid = new Map();
  const addresses = new Set();
  for (const cell of table.cells) {
    if (cell?.isVisible !== true) continue;
    const {rowSequence:row,columnSequence:column,value,address} = cell;
    if (!Number.isSafeInteger(row) || row<1 || row>500 || !Number.isSafeInteger(column) || column<1 || column>width ||
        address!==String.fromCharCode(64+column)+row || addresses.has(address) ||
        cell.metaTableId!==table.metaTableId || cell.metaTableCode!==table.code ||
        (value!==null && typeof value!=="string" && typeof value!=="number")) return null;
    addresses.add(address);
    if (!grid.has(row)) grid.set(row, Array(width).fill(""));
    grid.get(row)[column-1] = value==null ? "" : String(value);
  }
  return [...grid].sort(([a],[b])=>a-b).map(([,values])=>values);
}

const agricultureComponents = [
  "جمع فروش داخلی", "جمع فروش صادراتی", "ارزش منصفانه تولیدات کشاورزی",
  "خالص افزایش (کاهش) ارزش منصفانه دارائیهای زیستی غیر مولد", "بهای تمام شده انتسابی",
].map(normLabel);

function readAgricultureDecision(rows, periodEnd) {
  const [h0, h1, ...items] = rows;
  if (!h0 || !h1 || normLabel(h0[0])!==normLabel("نام محصول") ||
      !normLabel(h0[13]).startsWith(normLabel("دوره یک ماهه منتهی به")) ||
      !normLabel(h0[17]).startsWith(normLabel("از ابتدای سال مالی تا تاریخ")) ||
      jalaliStr(h0[13])!==periodEnd || jalaliStr(h0[17])!==periodEnd ||
      ![16,20].every(i=>normLabel(h1[i])===normLabel("مبلغ فروش (میلیون ریال)"))) return null;
  const required = [...agricultureComponents, normLabel("جمع درآمدهای عملیاتی")];
  const selected = new Map();
  for (const row of items) {
    const label=normLabel(row[0]);
    if (!required.includes(label)) continue;
    if (selected.has(label)) return null;
    selected.set(label,row);
  }
  if (selected.size!==required.length) return null;
  const total=selected.get(required.at(-1));
  const result=[16,20].map(column=>{
    const value=cellNum(total[column]);
    const sub=agricultureComponents.map(label=>cellNum(selected.get(label)[column]));
    return Number.isSafeInteger(value)&&sub.every(Number.isSafeInteger)&&Math.abs(sub.reduce((a,b)=>a+b,0)-value)<=1
      ? value : null;
  });
  return result.every(Number.isSafeInteger) ? {amount:result[0],cumulative:result[1]} : null;
}

// Some first-period reports omit prior-period and correction columns.
function sumDeclaredColumns(items, month, cumulative) {
  const total=items.at(-1);
  if(items.length<2 || normLabel(total?.[0])!=="جمع")return null;
  const names=new Set(), sums=[0,0];
  for(const row of items.slice(0,-1)){
    const name=normLabel(row[0]), values=[cellNum(row[month]),cellNum(row[cumulative])];
    if(!name || name==="جمع" || names.has(name) || !values.every(Number.isSafeInteger))return null;
    names.add(name);
    for(let i=0;i<2;i++)sums[i]+=values[i];
  }
  const reported=[cellNum(total[month]),cellNum(total[cumulative])];
  if(!reported.every((v,i)=>Number.isSafeInteger(v)&&Number.isSafeInteger(sums[i])&&Math.abs(v-sums[i])<=1))return null;
  return {amount:reported[0],cumulative:reported[1]};
}
export function readEstateDecision(rows,end) {
  const [h,...items]=rows;
  if(normLabel(h?.[0])!=="شرح" || !normLabel(h[4]).startsWith(normLabel("درآمد محقق شده طی دوره یک ماهه منتهی به")) ||
     !normLabel(h[5]).startsWith(normLabel("جمع درآمد محقق شده از ابتدای سال مالی تا")) ||
     ![4,5].every(i=>jalaliStr(h[i])===end))return null;
  return sumDeclaredColumns(items,4,5);
}
export function readInsuranceDecision(rows,end) {
  const [dates,measure,unit,...items]=rows;
  if(!normLabel(dates?.[11]).startsWith(normLabel("دوره یک ماهه منتهی به")) ||
     !normLabel(dates?.[15]).startsWith(normLabel("از ابتدای سال مالی تا پایان")) ||
     ![11,15].every(i=>jalaliStr(dates[i])===end && normLabel(measure?.[i])===normLabel("حق بیمه صادره (شامل قبولی اتکایی)") &&
       normLabel(unit?.[i])===normLabel("مبلغ (میلیون ریال)")))return null;
  return sumDeclaredColumns(items,11,15);
}
function readFinancingDecision(rows, periodEnd) {
  const [header,...items]=rows;
  const labels=items.map(row=>normLabel(row[0]));
  if (!header || normLabel(header[0])!=="شرح" ||
      !normLabel(header[4]).startsWith(normLabel("درآمد محقق شده طی دوره یک ماهه منتهی به")) ||
      !normLabel(header[5]).startsWith(normLabel("جمع درآمد محقق شده از ابتدای سال مالی تا پایان")) ||
      jalaliStr(header[4])!==periodEnd||jalaliStr(header[5])!==periodEnd||
      !labels.includes(normLabel("درآمد بازارگردانی"))||!labels.includes(normLabel("درآمد تعهد پذیره نویسی"))) return null;
  if(normLabel(header[2])==="اصلاحات")return readIncomeTotal(items,8,1);
  if(![header,...items].every(row=>[1,2,3].every(i=>!normLabel(row[i]))))return null;
  return sumDeclaredColumns(items,4,5);
}

// Service v3 shows recognized income directly, including an empty input row.
export function readServiceDecisionRows(rows, periodEnd) {
  const [group, header, ...items] = rows;
  const label = text => normLabel(text).replace("شناساسی", "شناسایی");
  if (normLabel(group?.[0]) !== normLabel("شرح خدمات یا فروش") ||
      normLabel(group?.[3]) !== normLabel("درآمد شناسایی شده") ||
      !label(header?.[6]).startsWith(normLabel("درآمد شناسایی شده طی دوره یک ماهه منتهی به")) ||
      !label(header?.[7]).startsWith(normLabel("درآمد شناسایی شده از اول سال مالی تا پایان دوره مالی منتهی به")) ||
      ![6,7].every(i => jalaliStr(header[i]) === periodEnd)) return null;
  const total = items.pop();
  if (normLabel(total?.[0]) !== "جمع" || !items.some(row => normLabel(row[0]))) return null;
  const sums = [0,0];
  for (const row of items) {
    const amounts = [cellNum(row[6]),cellNum(row[7])];
    if (normLabel(row[0]) === "جمع" || !amounts.every(Number.isSafeInteger) ||
        (!normLabel(row[0]) && amounts.some(n => n !== 0))) return null;
    for (let i=0;i<2;i++) sums[i]+=amounts[i];
  }
  const totals=[cellNum(total[6]),cellNum(total[7])];
  if(!totals.every((n,i)=>Number.isSafeInteger(n)&&Number.isSafeInteger(sums[i])&&Math.abs(n-sums[i])<=1)) return null;
  return {amount:totals[0],cumulative:totals[1]};
}
const supplementalDecisionProfiles=new Map([
  ['5',{code:1704,alias:'ServicesAndSale',unit:'کلیه مبالغ درج شده به میلیون ریال می باشد',width:10,read:readServiceDecisionRows}],
  ['1',{code:3145,alias:'RealizedOperatingIncome',unit:'کلیه مبالغ به میلیون ریال است',width:6,read:readEstateDecision}],
  ['6',{code:2639,alias:'MonthlyPerformance',unit:'کلیه مبالغ درج شده به میلیون ریال می باشد.',width:19,read:readInsuranceDecision}],
]);
export async function readSupplementalMonthlyDecision(a) {
  const meta=metaFrom(a,"ن-۳۰");
  const p=supplementalDecisionProfiles.get(monthlyWorkbookType(a));
  if(!p || meta.period_months!==1 || !meta.period_end)return null;
  const source=await loadMonthlyDecision(a,meta);
  if(!source)return null;
  const tables=source.sheet.tables.filter(t=>t.code===p.code&&t.aliasName===p.alias);
  if(tables.length!==1)return null;
  const [table]=tables;
  if(table.sheetCode!==source.sheet.code || normLabel(table.description)!==normLabel(p.unit))return null;
  const rows=gridRows(table,p.width);
  const total=rows&&p.read(rows,meta.period_end);
  if(!total)return null;
  return {...sectorMonthlyData(meta,monthlySectorProfile(a),total),monthly_source:{
    url:source.url,sha256:source.sha256,tracing_no:source.tracingNo,sheet_code:source.sheet.code,table_code:table.code
  }};
}
const monthlyDecisionTables = new Map([
  ["agriculture_operating_income",{code:1197,alias:"MonthlyOperatingRevenues",width:26,read:readAgricultureDecision}],
  ["financing_service_income",{code:2162,alias:"RevenuesServiceDeliveryRealized",width:8,read:readFinancingDecision}],
]);

function normalizeMonthlyDecision(source,meta,profile) {
  if (!source) return null;
  const descriptor=monthlyDecisionTables.get(profile);
  const candidates=source.sheet.tables.filter(table=>table?.code===descriptor.code&&table.aliasName===descriptor.alias);
  if (candidates.length!==1) return null;
  const table=candidates[0];
  if (table.sheetCode!==source.sheet.code||normLabel(table.description)!==normLabel("کلیه مبالغ به میلیون ریال است")) return null;
  const rows=gridRows(table,descriptor.width);
  const total=rows&&descriptor.read(rows,meta.period_end);
  if (!total) return null;
  return {...sectorMonthlyData(meta,profile,total),monthly_source:{
    url:source.url,sha256:source.sha256,tracing_no:source.tracingNo,sheet_code:source.sheet.code,table_code:table.code,
  }};
}

export async function readIndustrialMonthlyDecision(a, {timeoutMs=15000}={}) {
  if (!isIndustrialMonthlyWorkbook(a)) return null;
  const meta = metaFrom(a, "ن-۳۰");
  if (meta.period_months !== 1 || !meta.period_end) return null;
  const source = await loadMonthlyDecision(a, meta, {timeoutMs});
  if (!source) return null;
  const tables = source.sheet.tables.filter(t => t?.code === 1197 && t.aliasName === "ProductionAndSales");
  if (tables.length !== 1) return null;
  const [table] = tables;
  if (table.sheetCode !== source.sheet.code ||
      normLabel(table.description) !== normLabel("کلیه مبالغ به میلیون ریال است")) return null;
  const rows = gridRows(table, 26);
  if (!rows) return null;
  const [groups, columns, ...details] = rows;
  if (!groups || !columns || normLabel(groups[0]) !== "شرح" || normLabel(columns[0]) !== normLabel("نام محصول") ||
      !normLabel(groups[13]).startsWith(normLabel("دوره یک ماهه منتهی به")) ||
      !normLabel(groups[17]).startsWith(normLabel("از ابتدای سال مالی تا تاریخ")) ||
      ![13, 17].every(i => jalaliStr(groups[i]) === meta.period_end) ||
      ![16, 20].every(i => normLabel(columns[i]) === normLabel("مبلغ فروش (میلیون ریال)"))) return null;
  const total = details.filter(row => normLabel(row[0]) === "جمع");
  if (total.length !== 1 || total[0] !== details.at(-1) ||
      ![16, 20].every(i => Number.isSafeInteger(cellNum(total[0][i])))) return null;
  const data = normalizeN30([rows], meta);
  if (data?.unit !== "میلیون ریال" || data.period_total_amount !== cellNum(total[0][16]) ||
      data.fy_cumulative_amount !== cellNum(total[0][20])) return null;
  data.monthly_source = {
    url: source.url, sha256: source.sha256, tracing_no: source.tracingNo, sheet_code: source.sheet.code, table_code: table.code,
  };
  industrialMonthlyDecisions.set(data, { link: a.link, symbol: a.l18, period: meta.period_end, json: JSON.stringify(data) });
  return data;
}

/** دانلود اکسل اطلاعیه و نرمال‌سازی — null یعنی پارس ناموفق (درج نکنید). */
export async function downloadAndParse(a, kind, onDownloaded = () => {}, onRejected) {
  if (kind === "ن-۳۰" && monthlyDecisionTypeWithoutWorkbook(a?.link, a?.link_excel) === "0") {
    const data = await readIndustrialMonthlyDecision(a);
    onDownloaded();
    return data ?? notifyAdmissionRejection(onRejected, kind, "unsupported_layout");
  }
  const sector=kind==="ن-۳۰" ? monthlySectorProfile(a) : null;
  if (monthlyDecisionTables.has(sector)) {
    const meta=metaFrom(a,kind);
    const source=meta.period_months===1&&meta.period_end ? await loadMonthlyDecision(a,meta,{fetchImpl:fetch}) : null;
    onDownloaded();
    return normalizeMonthlyDecision(source,meta,sector) ?? notifyAdmissionRejection(onRejected,kind,"unsupported_layout");
  }
  let body = null;
  let html;
  try {
    html = await downloadExcelHtml(a.link_excel, kind === "ن-۳۰" ? value => { body = value; } : undefined);
  } catch (excelError) {
    // A failed Excel endpoint must not hide a valid same-report publisher
    // statement. Local quota deferrals still stop immediately; unsupported or
    // rejected fallback content retains the original download failure stage.
    if (excelError?.code === "codal_document_transport" && kind === "ن-۳۰" && isIndustrialMonthlyWorkbook(a)) {
      const verified = await readIndustrialMonthlyDecision(a);
      if (!verified) throw excelError;
      onDownloaded();
      return verified;
    }
    if (kind !== "ن-۱۰" || isBrsLocalDeferral(excelError) ||
        (isCodalSourceDeferred(excelError) && excelError.code !== "codal_document_transport")) throw excelError;
    const result = await loadDecisionStatement(a, metaFrom(a, kind), { fetchImpl: fetch });
    if (!result.data) throw excelError;
    onDownloaded();
    return result.data;
  }
  // Stage boundary only: never pass report content to diagnostics.
  const meta = metaFrom(a, kind);
  if (kind === "ن-۱۰") {
    let rejection;
    const legacy = admitN10Html(html, meta, event => { rejection ??= event; });
    if (legacy) { onDownloaded(); return legacy; }
    // Discovery remains the shared BRSAPI feed. The official statement pages
    // supplement missing Excel context; they never bypass financial validation.
    const result = await loadDecisionStatement(a, meta, { fetchImpl: fetch });
    onDownloaded();
    if (result.data) return result.data;
    return notifyAdmissionRejection(onRejected, kind, rejection?.reason ?? "context_invalid");
  }
  onDownloaded();
  const source = body && sameQuantityResponseSource(body.sourceRef, body.responseUrl)
    ? { version: 1, sourceId: body.sourceRef, htmlSha256: createHash("sha256").update(body.htmlBytes).digest("hex"),
      htmlBytes: body.htmlBytes, symbol: meta.symbol, periodEnd: meta.period_end } : null;
  if (sector) {
    const sectorData = source ? normalizeSectorN30(html, meta, sector) : null;
    return sectorData ?? notifyAdmissionRejection(onRejected, kind, "unsupported_layout");
  }
  let rejection;
  const data = normalizeN30(parseHtmlTables(html), { ...meta, quantity_source: source }, event => { rejection = event; });
  if (!data && rejection?.reason === "period_unverified" && source && isIndustrialMonthlyWorkbook(a)) {
    const verified = await readIndustrialMonthlyDecision(a);
    if (verified) return verified;
  }
  if (!data) return notifyAdmissionRejection(onRejected, kind, rejection?.reason ?? "unspecified");
  if (data?.sales_zero_reported && (!source || !isIndustrialMonthlyWorkbook(a))) {
    return notifyAdmissionRejection(onRejected,kind,"zero_sales_only");
  }
  if (data?.quantity_source && typeof a.link === "string" && a.link.trim() && a.link.trim() === a.link) {
    const receipt = {
      version: 1, symbol: a.l18, report_kind: kind, announcement_link: a.link, source_url: versionedUrl(a.link),
      link_excel: a.link_excel, response_url: body.responseUrl, period_end_jalali: meta.period_end,
      parser_version: PARSER_VERSION, html_sha256: source.htmlSha256,
      source: structuredClone(data.quantity_source),
    };
    monthlyQuantityCaptures.set(data, { dataJson: JSON.stringify(data), receipt });
  }
  return data;
}

/** Same immutable row for collector writes and operator dry-run review. */
export function buildParsedReportRow(a, kind, data, priorQuantityReport = null) {
  const meta = metaFrom(a, kind);
  const decision = kind === "ن-۳۰" && industrialMonthlyDecisions.get(data);
  const parserVersion = decision && decision.link === a.link && decision.symbol === a.l18 &&
      decision.period === meta.period_end && decision.json === JSON.stringify(data)
    ? MONTHLY_PERIOD_REPAIR_VERSION : PARSER_VERSION;
  const captured = data && typeof data === "object" ? monthlyQuantityCaptures.get(data) : null;
  const quantityCapture = kind === "ن-۳۰" && captured && captured.dataJson === JSON.stringify(data)
    && captured.receipt.symbol === a.l18 && captured.receipt.announcement_link === a.link
    && captured.receipt.link_excel === a.link_excel && captured.receipt.period_end_jalali === meta.period_end
    && captured.receipt.source_url === versionedUrl(a.link) && captured.receipt.parser_version === PARSER_VERSION
    ? structuredClone(captured.receipt) : null;
  let storedVersion = parserVersion;
  if (priorQuantityReport) {
    if (parserVersion !== PARSER_VERSION || !quantityCapture || data?.unit !== "میلیون ریال"
      || !Number.isSafeInteger(priorQuantityReport.id) || priorQuantityReport.id <= 0
      || priorQuantityReport.symbol !== a.l18 || ![versionedUrl(a.link),versionedUrl(a.link, MONTHLY_PERIOD_REPAIR_VERSION)].includes(priorQuantityReport.url)
      || priorQuantityReport.period !== data.period_end || !Number.isSafeInteger(priorQuantityReport.amount)
      || priorQuantityReport.amount !== data.period_total_amount
      || (priorQuantityReport.cumulative != null && priorQuantityReport.cumulative !== data.fy_cumulative_amount))
      throw new Error("historical quantity capture mismatch");
    storedVersion = 4;
    quantityCapture.parser_version = storedVersion;
    quantityCapture.source_url = versionedUrl(a.link, storedVersion);
  }
  const row = {
    symbol: a.l18,
    company_name: meta.company_name,
    report_kind: kind,
    period_end: jalaliStrToGregorian(meta.period_end),
    title: a.title || null,
    source_url: versionedUrl(a.link, storedVersion),
    published_at: null,
    data,
    raw: {
      date_publish: a.date_publish ?? null,
      time_publish: a.time_publish ?? null,
      link_pdf: a.link_pdf ?? null,
      link_excel: a.link_excel ?? null,
      code: a.code ?? null,
      period_end_jalali: meta.period_end,
      audited: meta.audited,
      period_months: meta.period_months,
      parser_version: storedVersion,
      ...(priorQuantityReport ? {previous_report_id: priorQuantityReport.id} : {}),
      announcement_link: a.link,
      discovered_by: "engine-v3",
      ...(quantityCapture ? { quantity_capture: quantityCapture } : {}),
    },
  };
  return row;
}

/** Returns the actual 0/1 count; zero resolves only after confirming the exact
 * stored report with non-null data. Unconfirmed persistence rejects before any
 * caller can clear its failure ledger or mark the URL as known. */
export async function insertParsedReport(a, kind, data) {
  return await insertReport(buildParsedReportRow(a, kind, data));
}

/** دامپ تشخیصی ساختار جدول‌های یک اکسل واقعی به Supabase — وقتی لبهٔ لیارا از خارج در دسترس نیست.
 * فعال‌سازی: CODAL_DEBUG_EXCEL_URL را ست کنید؛ خروجی در ir_market_snapshots (key='codal_debug'). */
export async function codalDebugDump() {
  const target = process.env.CODAL_DEBUG_EXCEL_URL;
  if (!target || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const html = await downloadExcelHtml(target);
    const tables = parseHtmlTables(html);
    // برای هر جدول: ابعاد + تا ۲۵ ردیف اول (هر ردیف تا ۶ سلول، هر سلول تا ۴۰ نویسه).
    const dump = tables.map((t, i) => ({
      i,
      rows: t.length,
      cols: Math.max(...t.map((r) => r.length)),
      sample: t.slice(0, 12).map((r) => r.map((c) => String(c).slice(0, 34))),
    }));
    const body = [{
      key: "codal_debug",
      payload: { url: target, bytes: html.length, tables: dump.length, dump },
    }];
    const res = await fetch(`${SUPABASE_URL}/rest/v1/ir_market_snapshots?on_conflict=key`, {
      method: "POST",
      headers: { ...SB_HDRS(), Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    console.log(`codal debug dump: ${dump.length} tables, push HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    console.error("codal debug dump error:", errMsg(e));
    return false;
  }
}

/** دریافت خام یک اکسل کدال از داخل ایران — برای تحلیل ساختار جدول‌ها در توسعه. */
export async function codalRawExcel(excelUrl) {
  if (!/^https:\/\/excel\.codal\.ir\//.test(excelUrl)) throw new Error("only excel.codal.ir urls");
  return await downloadExcelHtml(excelUrl);
}

/** تست تشخیصی: یک نماد را زنده پردازش و خلاصهٔ نتیجهٔ پارس را برمی‌گرداند (بدون درج). */
export async function codalTest(symbol) {
  const out = { symbol, announcements: 0, samples: [] };
  const [fs, monthly] = await Promise.all([
    fetchAnnouncements(symbol, 1),
    fetchAnnouncements(symbol, 3),
  ]);
  out.announcements = fs.length + monthly.length;
  let dl = 0;
  for (const a of [...fs, ...monthly]) {
    const kind = classify(a);
    if (!kind || !a.link_excel || dl >= 2) continue;
    dl++;
    const s = { kind, title: a.title, excel: a.link_excel, parsed: false, summary: null, error: null };
    try {
      const html = await downloadExcelHtml(a.link_excel);
      const tables = parseHtmlTables(html);
      s.tables = tables.length;
      s.bytes = html.length;
      const meta = metaFrom(a, kind);
      const data = kind === "ن-۱۰" ? admitN10Html(html, meta) : normalizeN30(tables, meta);
      if (data) {
        s.parsed = true;
        s.summary = kind === "ن-۱۰"
          ? { revenue: data.standalone.revenue, net_profit: data.standalone.net_profit, eps: data.standalone.eps_rial ?? null, prior_revenue: data.standalone.prior?.revenue ?? null, period_end: data.period_end, months: data.period_months }
          : { products: data.products.length, total: data.period_total_amount, period_end: data.period_end, first: data.products[0]?.product_name ?? null };
      }
    } catch (e) {
      s.error = errMsg(e);
    }
    out.samples.push(s);
  }
  return out;
}
