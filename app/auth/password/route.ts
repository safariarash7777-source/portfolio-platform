import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { normalizeReturnPath } from "@/components/account/returnPath";
import { withDeadline } from "@/lib/deadline";

const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

// Native form submission when the browser has not loaded the client bundle.
// Authorization stays with the existing provider and the protected destination.
export async function POST(request: NextRequest) {
  const { origin } = new URL(request.url);
  const reject = (status: number) => new NextResponse(null, { status, headers: privateHeaders });
  if (request.headers.get("origin") !== origin) return reject(403);
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return reject(415);
  if (Number(request.headers.get("content-length")) > 16_384) return reject(413);

  let next = "/dashboard";
  const retry = (error: string) => {
    const target = new URL("/login", origin);
    target.searchParams.set("next", next);
    target.searchParams.set("error", error);
    return NextResponse.redirect(target, { status: 303, headers: privateHeaders });
  };

  try {
    const body = await request.text();
    if (body.length > 16_384) return reject(413);
    const fields = new URLSearchParams(body);
    next = normalizeReturnPath(fields.get("next"));
    const email = fields.get("email")?.trim();
    const password = fields.get("password");
    if (!email || !password) return retry("login_missing");

    // Keep cookies staged until the sign-in succeeds. Never resend a POST on redirect.
    const response = NextResponse.redirect(new URL(next, origin), { status: 303, headers: privateHeaders });
    const { data, error } = await withDeadline(async (signal) => {
      const client = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          global: { fetch: (input, init) => fetch(input, { ...init, signal, cache: "no-store", redirect: "error" }) },
          cookies: {
            getAll: () => request.cookies.getAll(),
            setAll: (values) => {
              if (signal.aborted) return;
              for (const { name, value, options } of values) response.cookies.set(name, value, options);
            },
          },
        },
      );
      return client.auth.signInWithPassword({ email, password });
    }, 8_000, request.signal);
    if (error?.status === 429) return retry("login_wait");
    if (error?.status && error.status >= 500) return retry("login_unavailable");
    if (error || !data.session || !data.user) return retry("login_failed");
    return response;
  } catch {
    return retry("login_unavailable");
  }
}
