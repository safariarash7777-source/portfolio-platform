// A publisher challenge is an access failure, never a bad financial report.
// Shared by Excel and official sheet readers. Persist the hold in their existing
// cycle state; no credential, CAPTCHA submission or alternate route is used.
const HOLD_MS = 6 * 60 * 60 * 1000;
const transportCodes = new Set(['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);
function isTransportFailure(error) {
  if (transportCodes.has(error?.code) || error?.name === 'TimeoutError') return true;
  return Array.isArray(error?.errors) && error.errors.length > 0 && error.errors.every(isTransportFailure);
}
export const isCodalSourceDeferred = error => ['codal_source_challenge', 'codal_document_transport'].includes(error?.code);
export function isCodalChallengeHtml(html) {
  return /id\s*=\s*["']captchaCode["']/i.test(html) && /id\s*=\s*["']captchaImage["']/i.test(html)
    && /کد امنیتی|تأیید کاربر/.test(html);
}
export function createCodalAccessGuard({ now = Date.now } = {}) {
  let until = 0;
  const error = () => Object.assign(new Error('codal_source_challenge'), { code: 'codal_source_challenge', noRetry: true });
  return {
    documentError(cause) {
      const transient = isTransportFailure(cause) || isTransportFailure(cause?.cause);
      return transient ? Object.assign(new Error('codal_document_transport'), { code: 'codal_document_transport', cause }) : cause;
    },
    check() { if (until > now()) throw error(); },
    inspect(html) {
      if (isCodalChallengeHtml(html)) {
        until = Math.max(until, now() + HOLD_MS);
        throw error();
      }
    },
    restore(value) {
      if (value == null) return;
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('codal source hold invalid');
      until = Math.max(until, value);
    },
    snapshot() { return until; },
  };
}
export const codalAccess = createCodalAccessGuard();
