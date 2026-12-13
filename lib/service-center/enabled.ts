export function servicesEnabled() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origin = process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_ENV === "production" || process.env.SERVICE_CENTER_MODE !== "synthetic-only" ||
      !origin || !url || url !== process.env.SERVICE_CENTER_TEST_URL || !process.env.SERVICE_CENTER_TEST_KEY) return false;
  try {
    const target = new URL(origin);
    if (target.origin !== origin || /(^|\.)arashsafari\.org\.?$/i.test(target.hostname)) return false;
    return target.protocol === "https:" || ["localhost", "127.0.0.1"].includes(target.hostname);
  } catch { return false; }
}
