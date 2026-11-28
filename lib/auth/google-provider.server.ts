import "server-only";

// The compact gateway requires an anonymous API key, including on browser redirects.
export async function googleProviderRedirect(url: URL) {
  const response = await fetch(url, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
    redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(10000),
  });
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || !location) throw new Error("Google provider redirect unavailable");
  return new URL(location);
}
