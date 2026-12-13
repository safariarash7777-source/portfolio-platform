export function servicesEnabled() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return process.env.VERCEL_ENV !== "production" &&
    process.env.SERVICE_CENTER_MODE === "synthetic-only" &&
    !!url && url === process.env.SERVICE_CENTER_TEST_URL &&
    !!process.env.SERVICE_CENTER_TEST_KEY;
}
