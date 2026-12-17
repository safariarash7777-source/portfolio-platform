import type { StatsFs } from 'node:fs';
import type { AgentCheck } from '../../lib/intelligence/operational-agents';

type Capacity = Pick<StatsFs, 'bsize' | 'blocks' | 'bfree' | 'bavail'>;
const gibibyte = 1024 ** 3;

export function checkDiskSpace(read: () => Capacity): AgentCheck {
  const base = { key: 'root_disk_space', label: 'فضای آزاد دیسک مشترک' };
  try {
    const { blocks, bfree, bavail, bsize } = read();
    if (![blocks, bfree, bavail, bsize].every(Number.isSafeInteger) ||
        bsize <= 0 || blocks <= 0 || bfree > blocks || bavail > bfree || bavail < 0) {
      throw new Error('invalid_disk_counters');
    }
    const availableBytes = bavail * bsize;
    const usableBlocks = blocks - bfree + bavail;
    if (usableBlocks <= 0 || !Number.isSafeInteger(availableBytes)) throw new Error('invalid_disk_capacity');
    const percent = 100 * bavail / usableBlocks;
    const low = availableBytes < 2 * gibibyte || percent < 10;
    const format = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 });
    const detail = `فضای قابل استفاده ${format.format(availableBytes)} بایت (${format.format(percent)}٪) است.`;
    return { ...base, state: low ? 'failed' : 'ok', detail: low
      ? detail + ' فضای آزاد زیر ۱۰ درصد یا ۲ گیبی‌بایت است. اپراتور دیسک را بررسی کند.'
      : detail };
  } catch {
    return { ...base, state: 'unknown', detail: 'اندازه‌گیری فضای آزاد دیسک ممکن نشد.' };
  }
}
