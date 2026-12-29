const minute = 60_000;
export function rateLimitUntil(header, now = Date.now()) {
  const value = typeof header === 'string' ? header.trim() : '';
  const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isSafeInteger(deadline) && deadline >= now
    ? Math.max(now + minute, deadline) : now + 6 * 60 * minute;
}

export function batchAfterHold(until, verified, now = Date.now()) {
  if (!until) return 6;
  if (now < until) return 0;
  if (verified < 1 || now - until < 10 * minute) return 1;
  if (verified < 3 || now - until < 30 * minute) return 2;
  return 6;
}
