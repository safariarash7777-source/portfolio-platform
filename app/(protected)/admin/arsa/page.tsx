import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isArsaOwner } from "@/lib/arsa/access.server";
import Research, { type ResearchData } from "./Research";
import OwnerScreen from "./OwnerScreen";

export const dynamic = "force-dynamic";
export const metadata = { title: "پژوهش خصوصی", robots: { index: false, follow: false, noarchive: true } };

// Pinned, read-only view of the historical R13 filings and rate series.
// No client-side fetch, public file, live-data dependency, or demo fallback.
function readSnapshot(): ResearchData | null {
  const encoded = process.env.ARSA_REPORT_R13;
  if (!encoded || encoded.length > 16384) return null;
  try {
    const raw = gunzipSync(Buffer.from(encoded, "base64"), { maxOutputLength: 131072 });
    const digest = createHash("sha256").update(raw).digest("hex");
    if (digest !== "66789ff299845c01604e1c48968cbeada7e1dcbfcd2cbe14fabfd099982c9902") return null;
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

export default async function ArsaPage() {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) redirect("/login?next=%2Fadmin%2Farsa");

  const profile = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile.error || !isArsaOwner(user, profile.data?.role)) notFound();

  const data = readSnapshot();
  if (!data) return <p role="alert">نسخهٔ معتبر گزارش آرسا در دسترس نیست. لطفاً بعداً دوباره بررسی کنید.</p>;
  return <OwnerScreen subject={user.id}><Research data={data} /></OwnerScreen>;
}
