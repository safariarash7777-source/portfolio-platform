import { readSymbolHistory, type MonthlyTableRead } from "./monthly-stored-history";

export async function readBrowserSymbolHistory(symbol:string, period:string, bindingDigest:string | null, signal:AbortSignal) {
  const monthlyUrl = process.env.NEXT_PUBLIC_MONTHLY_READ_URL;
  const monthlyAnon = process.env.NEXT_PUBLIC_MONTHLY_READ_ANON_KEY;
  const explicit = monthlyUrl !== undefined || monthlyAnon !== undefined;
  const url = explicit ? monthlyUrl : process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = explicit ? monthlyAnon : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon || !bindingDigest || !/^[a-f0-9]{64}$/.test(bindingDigest)) throw Error("Missing public history binding");
  const origin = new URL(url);
  const claims = JSON.parse(atob(anon.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash ||
      claims.role !== "anon" || claims.iss !== "supabase" || !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now()/1000) throw Error("Invalid public history binding");
  // Match the exact account-free pair actually used for this server response.
  const encoded = new TextEncoder().encode(JSON.stringify([url,anon]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",encoded));
  if (Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("") !== bindingDigest) throw Error("History binding changed");
  const deadline = AbortSignal.any([signal,AbortSignal.timeout(12000)]);
  const read: MonthlyTableRead = async (table,filters) => {
    const response = await fetch(url.replace(/\/+$/,"")+"/rest/v1/"+table+"?"+filters, {
      method:"GET", credentials:"omit", redirect:"error", cache:"no-store", signal:deadline,
      headers:{apikey:anon,Authorization:"Bearer "+anon},
    });
    if (!response.ok) throw Error("Public history unavailable");
    const rows = await response.json();
    if (!Array.isArray(rows)) throw Error("Invalid history response");
    return rows;
  };
  return {...await readSymbolHistory(period,symbol,read,800), readState:"fresh" as const};
}
