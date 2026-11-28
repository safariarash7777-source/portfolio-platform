// Site check time is separate from report date, publication and capture.
export const MONTHLY_SCREEN_FRESH_MS = 60_000;
export const MONTHLY_SCREEN_RETAIN_MS = 6 * 60 * 60_000;

export function lastCompletedMonth() {
  const date = new Intl.DateTimeFormat("en-US-u-ca-persian-nu-latn", {
    year: "numeric", month: "numeric", timeZone: "Asia/Tehran",
  }).formatToParts(new Date());
  const year = Number(date.find(part => part.type === "year")?.value);
  const month = Number(date.find(part => part.type === "month")?.value);
  return `${month === 1 ? year - 1 : year}-${String(month === 1 ? 12 : month - 1).padStart(2, "0")}`;
}
