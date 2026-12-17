import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main, projectLinux, projectWindows, render } from './codal-health.mjs';

const now = Date.parse('2026-02-14T11:00:00Z');
const hour = 3_600_000;
const windows = () => ({
  hold: now + hour,
  retry: { 1: now - 60_000, 2: now + 60_000 },
  historyQueue: [{ symbol: 'PRIVATE_SYMBOL' }],
  lastStored: { at: new Date(now - 5).toISOString(), symbol: 'PRIVATE_SYMBOL' },
  review: { 3: { outcome: 'unknown_write', reason: '<script>SECRET</script>' }, 4: { outcome: 'review' } },
  pending: { stage: 'store' },
  cycles: [
    { at: now - 25 * hour, end: 'complete', finishedAt: now - 24 * hour, events: [{ outcome: 'stored' }] },
    { at: now - hour, end: 'complete', finishedAt: now - 100, recovered: 7, events: [
      { outcome: 'stored', kind: 'live', ms: 600, symbol: 'PRIVATE_SYMBOL' },
      { outcome: 'review', kind: 'repair', ms: 300, category: 'extraction' },
      { outcome: 'retry', kind: 'live', ms: 150, category: '<img src=x>' },
    ] },
    { at: now - 6, events: [] },
  ],
});

const linux = () => ({
  schemaVersion: 1,
  observedAt: now,
  freshUntil: now + hour,
  rangeStart: now - hour,
  rangeEnd: now,
  service: { state: 'active' },
  publisher: { state: 'clear' },
  metrics: {
    lastStoreVerified: now - 100, queueSize: 2, oldestQueuedAt: now - hour, unknownWrites: 0,
    newNotices: 4, downloaded: 3, processed: 2, stored: 0, netCoverageGain: -2,
    rates: { download: { success: 3, attempts: 4 }, extract: { success: 1, attempts: 0 }, store: { success: 2, attempts: 1 } },
    failures: { extraction: 1, connection: 0, 'SECRET_CATEGORY': 3 },
  },
});

test('legacy counters are limited to retained closed cycles and protect fields', () => {
  const view = projectWindows(windows(), now);
  assert.equal(view.lastSuccessfulCycle, now - 100);
  assert.equal(view.lastStoreVerified, now - 5);
  assert.equal(view.lastDownloadValidated, undefined);
  assert.equal(view.queueSize, undefined);
  assert.equal(view.service, 'unknown');
  assert.equal(view.hold, 'active');
  assert.equal(view.unknownWrites, 1);
  assert.equal(view.local.recoveredReceipts, 1);
  assert.equal(view.local.repairAttempts, 1);
  assert.equal(view.local.attempts, 3);
  assert.equal(view.local.retryDue, 1);
  assert.equal(view.local.retryScheduled, 1);
  assert.equal(view.local.meanAttemptMs, 350);
  assert.equal(view.failures.extraction, 1);
  assert.equal(view.local.uncategorized, 1);
  const html = render(view, now);
  assert.equal(html, render(view, now));
  assert.doesNotMatch(html, /PRIVATE_SYMBOL|SECRET|<script|<img/);
  assert.match(html, /وضعیت سرویس تأیید نشده/);
  assert.match(html, /یک ارسال برای ثبت در انتظار/);
});

test('empty or uninstrumented legacy windows do not manufacture counts', () => {
  const view = projectWindows({ hold: 0, cycles: [], retry: {} }, now);
  assert.equal(view.unknownWrites, null);
  assert.equal(view.local.attempts, null);
  assert.equal(view.local.retryDue, 0);
  assert.equal(view.local.directReceipts, null);
  assert.equal(view.failures.extraction, null);
  assert.equal(view.lastSuccessfulCycle, null);
  assert.equal(view.hold, 'clear');
});

test('Linux rates require an observed denominator and known freshness', () => {
  const view = projectLinux(linux());
  assert.deepEqual(view.rates.download, { success: 3, attempts: 4 });
  assert.equal(view.rates.extract, null);
  assert.equal(view.rates.store, null);
  assert.equal(view.metrics.netCoverageGain, -2);
  assert.match(render(view, now), /سرویس فعال است/);
  assert.doesNotMatch(render(view, now), /SECRET_CATEGORY/);
  assert.match(render(view, now + 2 * hour), /مهلت اعتبار نمای سلامت گذشته است/);
  assert.match(render(projectLinux({ ...linux(), freshUntil: null }), now), /وضعیت سرویس تأیید نشده/);
  assert.match(render(view, now - hour), /ساعت تولید داشبورد از ساعت نمونه عقب‌تر است/);
  assert.equal(projectLinux({ ...linux(), publisher: { state: 'active', until: now - 1 } }).hold, 'unknown');
  assert.equal(projectLinux({ ...linux(), rangeStart: null, rangeEnd: null }).metrics.downloaded, null);
  assert.throws(() => projectLinux({ ...linux(), rangeEnd: now + 1 }), /Invalid Linux aggregate/);
});

test('private HTML is replaced atomically and validation failures preserve output and input', () => {
  const root = mkdtempSync(join(tmpdir(), 'codal-health-test-'));
  const input = join(root, 'aggregate.json');
  const output = join(root, 'health.html');
  const shared = join(root, 'shared');
  try {
    writeFileSync(input, JSON.stringify(linux()));
    main(['--linux-snapshot', input, '--out', output]);
    const html = readFileSync(output, 'utf8');
    assert.match(html, /<!doctype html>/);
    if (process.platform !== 'win32') {
      mkdirSync(shared, { mode: 0o755 });
      assert.throws(() => main(['--linux-snapshot', input, '--out', join(shared, 'health.html')]), /owner-only/);
    }
    assert.throws(() => main(['--linux-snapshot', input, '--out', input]), /Unsafe dashboard output/);
    assert.deepEqual(JSON.parse(readFileSync(input, 'utf8')), linux());
    writeFileSync(input, '{invalid');
    assert.throws(() => main(['--linux-snapshot', input, '--out', output]));
    assert.equal(readFileSync(output, 'utf8'), html);
  } finally {
    if (existsSync(input)) unlinkSync(input);
    if (existsSync(output)) unlinkSync(output);
    if (existsSync(shared)) rmdirSync(shared);
    rmdirSync(root);
  }
});

