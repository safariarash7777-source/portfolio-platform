import { NextRequest, NextResponse } from "next/server";
import { googleProviderRedirect } from "@/lib/auth/google-provider.server";

export async function GET(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN !== "true") return new Response(null, { status: 404 });
  const failure = new URL("/login?error=auth_callback_failed", request.url);
  const params = request.nextUrl.searchParams;
  if (!params.get("state") || !params.get("code") || params.has("error")) return NextResponse.redirect(failure);
  const upstream = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "") + "/auth/v1/callback");
  upstream.searchParams.set("state", params.get("state")!);
  upstream.searchParams.set("code", params.get("code")!);
  try {
    const target = await googleProviderRedirect(upstream);
    if (target.origin === request.nextUrl.origin && target.pathname === "/auth/callback" && target.searchParams.has("code")) {
      return NextResponse.redirect(target);
    }
  } catch { /* Leave the normal sign-in form available after provider failure. */ }
  return NextResponse.redirect(failure);
}
