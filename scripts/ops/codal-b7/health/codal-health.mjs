import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const DAY = 86_400_000;
const FAILURE_TYPES = Object.freeze({
  connection: 'ارتباط، DNS یا TLS',
  download: 'دریافت سند و پاسخ ناشر',
  access: 'محدودیت یا چالش ناشر',
  extraction: 'استخراج و ساختار سند',
  validation: 'اعتبارسنجی',
  storage: 'ذخیره‌سازی و رسید',
  unknown: 'علت دسته‌بندی‌نشده',
});
const SERVICE_STATES = Object.freeze({
  active: 'سرویس فعال است',
  inactive: 'سرویس غیرفعال است',
  failed: 'سرویس با خطا متوقف شده',
  unknown: 'وضعیت سرویس تأیید نشده',
});
const CYCLE_ENDS = ['complete', 'failed', 'interrupted'];
const ATTEMPT_OUTCOMES = ['stored', 'retry', 'review', 'unknown_write'];

const dict = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const number = (value) => Number.isFinite(value) && value >= 0 ? value : null;
const signedCount = (value) => Number.isSafeInteger(value) ? value : null;
const countMap = (source, keys) => Object.fromEntries(keys.map((key) => [key, count(source?.[key])]));

function instant(value) {
  const ms = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)
    ? Date.parse(value) : value;
  return Number.isSafeInteger(ms) && ms > 0 && ms < 253402300800000 ? ms : null;
}

function measuredRate(value) {
  const success = count(value?.success);
  const attempts = count(value?.attempts);
  return success !== null && attempts > 0 && success <= attempts ? { success, attempts } : null;
}

function newest(values) {
  return values.reduce((latest, value) => value !== null && (latest === null || value > latest) ? value : latest, null);
}

function startsAfter(cycles, observedAt) {
  return cycles.filter((cycle) => dict(cycle) && instant(cycle.at) !== null &&
    instant(cycle.at) >= observedAt - DAY && instant(cycle.at) <= observedAt && CYCLE_ENDS.includes(cycle.end));
}

export function projectWindows(state, observedAt) {
  if (!dict(state) || !Array.isArray(state.cycles) || !dict(state.retry)) throw new Error('Invalid Windows state');
  const retained = state.cycles.filter(dict);
  const closed = startsAfter(retained, observedAt);
  const eventsPresent = closed.every((cycle) => Array.isArray(cycle.events));
  const events = eventsPresent ? closed.flatMap((cycle) => cycle.events.filter(dict)) : [];
  const terminal = events.filter((event) => ATTEMPT_OUTCOMES.includes(event.outcome));
  const durations = terminal.map((event) => number(event.ms)).filter((value) => value !== null);
  const categorized = terminal.filter((event) => Object.hasOwn(FAILURE_TYPES, event.category));
  const review = dict(state.review) ? Object.values(state.review).filter(dict) : null;
  const retries = Object.values(state.retry).map(instant);
  const retryValid = retries.every((value) => value !== null);
  const explicitHold = state.hold === 0 || instant(state.hold) !== null;
  const holdUntil = instant(state.hold);
  const recoveredKnown = closed.every((cycle) => cycle.recovered === undefined || count(cycle.recovered) > 0);
  const reportCounts = (outcome) => !eventsPresent || closed.length === 0
    ? null : terminal.filter((event) => event.outcome === outcome).length;
  return {
    source: 'Windows · پرونده وضعیت محلی',
    observedAt,
    freshUntil: null,
    rangeStart: closed.length ? Math.min(...closed.map((cycle) => instant(cycle.at))) : null,
    rangeEnd: closed.length ? observedAt : null,
    service: 'unknown',
    hold: explicitHold ? (holdUntil > observedAt ? 'active' : 'clear') : 'unknown',
    holdUntil,
    lastSuccessfulCycle: newest(retained.filter((cycle) => cycle.end === 'complete').map((cycle) => instant(cycle.finishedAt))),
    lastStoreVerified: instant(state.lastStored?.at),
    unknownWrites: review === null ? null : review.filter((record) => record.outcome === 'unknown_write').length,
    failures: Object.fromEntries(Object.keys(FAILURE_TYPES).map((key) => [key, categorized.length
      ? categorized.filter((event) => event.category === key).length : null])),
    local: {
      retained: retained.length,
      closed: closed.length,
      completed: closed.filter((cycle) => cycle.end === 'complete').length,
      failed: closed.filter((cycle) => cycle.end === 'failed').length,
      interrupted: closed.filter((cycle) => cycle.end === 'interrupted').length,
      attempts: eventsPresent && closed.length ? terminal.length : null,
      directReceipts: reportCounts('stored'),
      recoveredReceipts: recoveredKnown && closed.length ? closed.filter((cycle) => cycle.recovered > 0).length : null,
      repairAttempts: eventsPresent && closed.length ? terminal.filter((event) => event.kind === 'repair').length : null,
      uncategorized: eventsPresent && closed.length ? terminal.filter((event) =>
        event.outcome !== 'stored' && !Object.hasOwn(FAILURE_TYPES, event.category)).length : null,
      meanAttemptMs: durations.length ? durations.reduce((sum, duration) => sum + duration, 0) / durations.length : null,
      timingSamples: durations.length,
      retryScheduled: retryValid ? retries.filter((time) => time > observedAt).length : null,
      retryDue: retryValid ? retries.filter((time) => time <= observedAt).length : null,
      manualReview: review === null ? null : review.filter((record) => record.outcome === 'review').length,
      issuerAnchors: Array.isArray(state.historyQueue) ? state.historyQueue.length : null,
      pendingStore: state.pending === null ? false : dict(state.pending) ? state.pending.stage === 'store' : null,
    },
  };
}

export function projectLinux(snapshot) {
  const observedAt = instant(snapshot?.observedAt);
  const freshUntil = instant(snapshot?.freshUntil);
  const rangeStart = instant(snapshot?.rangeStart);
  const rangeEnd = instant(snapshot?.rangeEnd);
  const service = snapshot?.service?.state;
  if (snapshot?.schemaVersion !== 1 || observedAt === null || !Object.hasOwn(SERVICE_STATES, service) ||
    !dict(snapshot.metrics) || (freshUntil !== null && freshUntil < observedAt) ||
    ((rangeStart !== null || rangeEnd !== null) && !(rangeStart !== null && rangeEnd !== null &&
      rangeStart < rangeEnd && rangeEnd <= observedAt))) {
    throw new Error('Invalid Linux aggregate');
  }
  const metrics = snapshot.metrics;
  const hold = snapshot.publisher?.state;
  const holdUntil = instant(snapshot.publisher?.until);
  return {
    source: 'Linux · نمای تجمیعی سرویس',
    observedAt,
    freshUntil,
    rangeStart,
    rangeEnd,
    service,
    hold: hold === 'active' && holdUntil > observedAt ? 'active'
      : hold === 'clear' && (holdUntil === null || holdUntil <= observedAt) ? 'clear' : 'unknown',
    holdUntil,
    lastSuccessfulCycle: instant(metrics.lastSuccessfulCycle),
    lastDownloadValidated: instant(metrics.lastDownloadValidated),
    lastStoreVerified: instant(metrics.lastStoreVerified),
    unknownWrites: count(metrics.unknownWrites),
    queueSize: count(metrics.queueSize),
    oldestQueuedAt: instant(metrics.oldestQueuedAt),
    metrics: {
      ...countMap(rangeStart !== null ? metrics : null, [
        'newNotices', 'downloaded', 'processed', 'stored', 'reprocessed', 'uniqueDocuments', 'amendments',
      ]),
      netCoverageGain: rangeStart !== null ? signedCount(metrics.netCoverageGain) : null,
    },
    failures: countMap(rangeStart !== null ? metrics.failures : null, Object.keys(FAILURE_TYPES)),
    rates: Object.fromEntries(['download', 'extract', 'store'].map((key) =>
      [key, rangeStart !== null ? measuredRate(metrics.rates?.[key]) : null])),
    meanProcessingMs: rangeStart !== null ? number(metrics.meanProcessingMs) : null,
    resources: {
      cpuPct: number(metrics.resources?.cpuPct),
      rssBytes: count(metrics.resources?.rssBytes),
      freeDiskBytes: count(metrics.resources?.freeDiskBytes),
    },
  };
}

const format = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
const timeFormat = new Intl.DateTimeFormat('fa-IR', {
  timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'medium',
});
const unavailable = '<span class="muted">ناموجود</span>';
const escape = (value) => String(value).replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fmt = (value, unit = '') => value == null ? unavailable : format.format(value) + (unit ? ' ' + unit : '');
const time = (value) => value == null ? unavailable :
  '<time datetime="' + new Date(value).toISOString() + '">' + escape(timeFormat.format(value)) + '</time>';
const mb = (value) => value == null ? unavailable : fmt(value / 1_048_576, 'مبی‌بایت');
const ratio = (value) => !value ? unavailable : fmt(value.success / value.attempts * 100, 'درصد') +
  ' <small>(' + fmt(value.success) + ' از ' + fmt(value.attempts) + ')</small>';
const rows = (items) => items.map(([name, value]) => `<div><dt>${escape(name)}</dt><dd>${value}</dd></div>`).join('');
const section = (name, items, note) => `<section><h2>${escape(name)}</h2>${note ? '<p>' + escape(note) + '</p>' : ''}
  <dl>${rows(items)}</dl></section>`;

export function render(report, generatedAt) {
  const { local, metrics: counts, rates, resources } = report;
  const clockInvalid = generatedAt < report.observedAt;
  const stale = report.freshUntil !== null && generatedAt > report.freshUntil;
  const alerts = [
    clockInvalid && 'ساعت تولید داشبورد از ساعت نمونه عقب‌تر است.',
    stale && 'مهلت اعتبار نمای سلامت گذشته است.',
    ['inactive', 'failed'].includes(report.service) && SERVICE_STATES[report.service],
    report.hold === 'active' && (generatedAt >= report.holdUntil
      ? 'مهلت ثبت‌شدهٔ توقف گذشته است. وضعیت تازه ناشر در نمای بعدی مشخص می‌شود.'
      : 'توقف دریافت از ناشر در زمان نمونه ثبت شده است.'),
    report.unknownWrites > 0 && 'ثبت‌هایی با نتیجه نامعلوم نیازمند بازخوانی رسید هستند.',
    local?.pendingStore && 'یک ارسال برای ثبت در انتظار تعیین تکلیف است.',
  ].filter(Boolean);
  const queueAge = report.queueSize > 0 && report.oldestQueuedAt > 0 && report.oldestQueuedAt <= report.observedAt
    ? (report.observedAt - report.oldestQueuedAt) / 60_000 : null;
  const context = [
    ['وضعیت سرویس', escape(stale || clockInvalid || report.freshUntil === null ? SERVICE_STATES.unknown : SERVICE_STATES[report.service])],
    ['زمان خواندن منبع', time(report.observedAt)], ['زمان ساخت نما', time(generatedAt)],
    ['آخرین چرخه کامل', time(report.lastSuccessfulCycle)],
    ['آخرین دریافت معتبر سند', time(report.lastDownloadValidated)],
    ['آخرین ثبت با رسید تطبیق‌یافته', time(report.lastStoreVerified)],
    ['محدودیت ثبت‌شدهٔ ناشر', report.hold === 'unknown' ? unavailable : report.hold === 'active' ? 'فعال در زمان نمونه' : 'فعال نبود در زمان نمونه'],
    ['مهلت ثبت‌شدهٔ محدودیت', time(report.holdUntil)],
    ['اعتبار نمای سرویس تا', time(report.freshUntil)],
    ['ثبت‌های با نتیجه نامعلوم', fmt(report.unknownWrites)],
    ['اندازه صف معتبر', fmt(report.queueSize)], ['سن قدیمی‌ترین مورد صف', fmt(queueAge, 'دقیقه')],
  ];
  const flow = [
    ['اطلاعیه‌های جدید', fmt(counts?.newNotices)], ['گزارش دریافت‌شده', fmt(counts?.downloaded)],
    ['گزارش پردازش‌شده', fmt(counts?.processed)], ['گزارش ذخیره‌شده', fmt(counts?.stored)],
    ['گزارش بازپردازش‌شده', fmt(counts?.reprocessed)], ['اسناد یکتا', fmt(counts?.uniqueDocuments)],
    ['اصلاحیه‌ها', fmt(counts?.amendments)], ['افزایش خالص پوشش شرکت‌ها', fmt(counts?.netCoverageGain)],
  ];
  const diagnostics = [
    ['موفقیت دریافت', ratio(rates?.download)], ['موفقیت استخراج', ratio(rates?.extract)],
    ['موفقیت ثبت', ratio(rates?.store)], ['میانگین زمان پردازش', fmt(report.meanProcessingMs, 'میلی‌ثانیه')],
    ...Object.entries(FAILURE_TYPES).map(([key, label]) => [label, fmt(report.failures?.[key])]),
  ];
  const resourceRows = [
    ['CPU پردازشگر', fmt(resources?.cpuPct, 'درصد')], ['حافظهٔ مقیم پردازشگر', mb(resources?.rssBytes)],
    ['فضای آزاد دیسک وضعیت', mb(resources?.freeDiskBytes)],
  ];
  const localRows = local ? [
    ['چرخه‌های نگه‌داری‌شده', fmt(local.retained)], ['چرخه‌های خاتمه‌یافته در نمونه', fmt(local.closed)], ['کامل', fmt(local.completed)],
    ['ناموفق', fmt(local.failed)], ['قطع‌شده', fmt(local.interrupted)], ['تلاش‌های خاتمه‌یافته', fmt(local.attempts)],
    ['تلاش‌های با رسید مستقیم', fmt(local.directReceipts)], ['رسیدهای بازیابی‌شده', fmt(local.recoveredReceipts)],
    ['تلاش‌های ترمیم تاریخی', fmt(local.repairAttempts)], ['نتیجه‌های بدون دسته علت', fmt(local.uncategorized)],
    ['میانگین زمان هر تلاش دارای اندازه‌گیری', fmt(local.meanAttemptMs, 'میلی‌ثانیه')],
    ['تلاش‌های دارای اندازه‌گیری', fmt(local.timingSamples)], ['تلاش مجدد زمان‌دار', fmt(local.retryScheduled)],
    ['تلاش مجدد سررسیدشده', fmt(local.retryDue)], ['پرونده‌های بررسی دستی', fmt(local.manualReview)],
    ['ناشرهای در گردش آرشیو', fmt(local.issuerAnchors)],
  ] : null;

  return `<!doctype html>
<html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>سلامت کدال</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#152331;font:1rem/1.65 Tahoma,Arial,sans-serif}
main{max-width:1180px;margin:auto;padding:2rem 1rem 3rem}header{margin-bottom:1.25rem}
h1,h2,p{margin:0 0 .45rem}h1{font-size:clamp(1.7rem,5vw,2.4rem)}h2{font-size:1.13rem}p,.muted,small{color:#4b5c6e}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:1rem;align-items:start}
section{background:white;border:1px solid #d5dfe6;border-radius:12px;padding:1rem;min-width:0}
dl{margin:.5rem 0 0}dl div{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;padding:.45rem 0;border-top:1px solid #edf1f4}
dd{margin:0;text-align:left;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;min-width:6rem}
.alerts{border:1px solid #cd9c46;background:#fff2db;color:#4e360c;border-radius:10px;padding:.7rem 2rem .7rem .75rem;margin:.75rem 0 1rem}
@media(max-width:440px){main{padding-top:1rem}dl div{gap:.65rem}dd{min-width:4rem}}
</style>
<body><main><header><h1>سلامت کدال</h1><p>${escape(report.source)}</p>
<p>بازهٔ آماری نمونه به وقت تهران از ${time(report.rangeStart)} تا ${time(report.rangeEnd)}</p></header>
${alerts.length ? '<ul class="alerts" aria-label="هشدارهای عملیاتی">' + alerts.map((alert) => '<li>' + escape(alert) + '</li>').join('') + '</ul>' : ''}
<div class="grid">
${section('سرویس، صف و ناشر', context)}
${section('گزارش‌ها و پوشش', flow)}
${section('نرخ‌ها و علت خطا', diagnostics, local ? 'علت خطا فقط برای تلاش‌های دسته‌بندی‌شدهٔ چرخه‌های نگه‌داری‌شده گزارش می‌شود.' : '')}
${section('مصرف منابع', resourceRows)}
${localRows ? section('شواهد عملیاتی ویندوز', localRows, 'آمار تلاش‌ها از چرخه‌های خاتمه‌یافته و نگه‌داری‌شده با زمان شروع در ۲۴ ساعت اخیر است. رسید و تلاش‌ها ممکن است شامل سند قدیمی یا تکراری باشند.') : ''}
</div></main></body></html>\n`;
}

function readSnapshot(path) {
  const fd = openSync(path, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 24 * 1024 * 1024) throw new Error('Invalid snapshot file');
    return { data: JSON.parse(readFileSync(fd, 'utf8')), observedAt: Math.trunc(stat.mtimeMs) };
  } finally {
    closeSync(fd);
  }
}

function persist(path, html, source) {
  const directory = realpathSync(dirname(path));
  const target = join(directory, basename(path));
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || (process.platform !== 'win32' &&
    (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))) throw new Error('Use an owner-only output directory');
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (target.toLowerCase() === realpathSync(source).toLowerCase() ||
    (existing && (!existing.isFile() || existing.isSymbolicLink()))) throw new Error('Unsafe dashboard output path');
  const temporary = join(directory, '.codal-health-' + randomUUID());
  try {
    writeFileSync(temporary, html, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, target);
  } finally {
    if (lstatSync(temporary, { throwIfNoEntry: false })) unlinkSync(temporary);
  }
}

export function main(args) {
  const { values } = parseArgs({ args, options: {
    'windows-state': { type: 'string' }, 'linux-snapshot': { type: 'string' }, out: { type: 'string' },
  } });
  const windows = values['windows-state'];
  const linux = values['linux-snapshot'];
  if (!values.out || Boolean(windows) === Boolean(linux)) throw new Error('Exactly one input and output are required');
  const source = resolve(windows || linux);
  const snapshot = readSnapshot(source);
  const generatedAt = Date.now();
  const report = windows ? projectWindows(snapshot.data, snapshot.observedAt) : projectLinux(snapshot.data);
  persist(resolve(values.out), render(report, generatedAt), source);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch {
    console.error('Codal health generation failed. Verify the input, schema and private output directory.');
    process.exitCode = 1;
  }
}

