import { NextRequest, NextResponse } from "next/server";
import { googleProviderRedirect } from "@/lib/auth/google-provider.server";
import { createClient } from "@/lib/supabase/server";
import { normalizeReturnPath, accountEntryHref } from "@/components/account/returnPath";

export async function POST(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN !== "true") return new Response(null, { status: 404 });
  const origin = request.nextUrl.origin;
  if (request.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  const form = await request.formData();
  const value = form.get("next");
  const next = normalizeReturnPath(typeof value === "string" ? value : null, "/dashboard");
  const callback = new URL("/auth/callback", origin);
  callback.searchParams.set("next", next);
  try {
    const client = await createClient();
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback.toString(), skipBrowserRedirect: true },
    });
    if (!error && data.url) {
      const authorize = new URL(data.url);
      const expected = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "") + "/auth/v1/authorize");
      if (authorize.origin === expected.origin && authorize.pathname === expected.pathname) {
        const google = await googleProviderRedirect(authorize);
        if (google.origin === "https://accounts.google.com") return NextResponse.redirect(google, 303);
      }
    }
  } catch {
    // Keep SDK and provider errors out of the redirect.
  }
  const failure = new URL(accountEntryHref("/login", next), origin);
  failure.searchParams.set("error", "auth_callback_failed");
  return NextResponse.redirect(failure, 303);
}
