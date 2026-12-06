import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isPlatform, isKind, detectPlatform } from "@/lib/content-hub";
import { runTelegramFeedSync } from "@/lib/telegram-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST  /api/admin/content — افزودنِ محتوا به هابِ محتوا (فقط ادمین).
// PATCH /api/admin/content — پنهان‌سازیِ (حذفِ نرمِ) یک محتوا (فقط ادمین).
// هر دو تابعِ SECURITY DEFINER خودشان admin را دوباره چک می‌کنند و audit می‌زنند.

async function requireAdmin(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "دسترسی غیرمجاز." }, { status: 401 }) };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "admin") {
    return { error: NextResponse.json({ error: "دسترسی غیرمجاز." }, { status: 403 }) };
  }
  return { supabase };
}

export async function POST(req: NextRequest) {
  const { supabase, error } = await requireAdmin(req);
  if (error) return error;

  let body: { platform?: unknown; kind?: unknown; content_url?: unknown; title?: unknown; description?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "درخواست نامعتبر." }, { status: 400 });
  }

  const url = typeof body.content_url === "string" ? body.content_url.trim() : "";
  if (!url) return NextResponse.json({ error: "لینکِ محتوا الزامی است." }, { status: 400 });

  // پلتفرم: اگر معتبر نبود، از روی لینک تشخیص بده.
  const platform = isPlatform(body.platform) ? body.platform : detectPlatform(url);
  if (platform === "youtube" || detectPlatform(url) === "youtube") return NextResponse.json({ error: "ویدیوهای یوتیوب از خوراک رسمی کانال دریافت می‌شوند." }, { status: 400 });
  if (!platform) {
    return NextResponse.json(
      { error: "شبکه مشخص نیست. لینکِ تلگرام، اینستاگرام یا توییتر بدهید یا شبکه را انتخاب کنید." },
      { status: 400 }
    );
  }
  const kind = isKind(body.kind) ? body.kind : "post";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";

  const { data: id, error: rpcError } = await supabase!.rpc("add_content_item", {
    p_platform: platform,
    p_kind: kind,
    p_content_url: url,
    p_title: title || null,
    p_description: description || null,
  });
  if (rpcError || !id) {
    console.error("add_content_item error:", rpcError?.message);
    return NextResponse.json({ error: rpcError?.message ?? "خطا در افزودن." }, { status: 500 });
  }

  return NextResponse.json({ id });
}

// PUT /api/admin/content — همگام‌سازیِ دستیِ هابِ محتوا با فیدِ عمومیِ تلگرام.
// ادمین اینجا احراز می‌شود؛ سپس منطقِ مشترک (سرویس‌رول) اجرا می‌شود. نتیجه به
// کاربر برمی‌گردد تا خودتشخیص باشد (چند پست پیدا/اضافه شد یا خطا).
export async function PUT(req: NextRequest) {
  const { error } = await requireAdmin(req);
  if (error) return error;

  const result = await runTelegramFeedSync();
  if (!result.ok) {
    // «پیکربندی ناقص» با «فید خوانده نشد» یکی نیست: یکی را ادمینِ Vercel حل
    // می‌کند و دیگری را تنظیماتِ کانال. یک پیامِ مشترک هر دو را کور می‌کرد.
    if (result.reason === "service_role_missing") {
      return NextResponse.json(
        { ...result, error: "content_sync_service_role_unavailable",
          missingEnv: "CONTENT_SYNC_SERVICE_ROLE_KEY",
          detail: "کلیدِ همگام‌سازیِ محتوای سرور تنظیم نشده است." },
        { status: 503 }
      );
    }
    const reason =
      result.reason === "feed_unreachable" || result.reason === "fetch_failed"
        ? "فیدِ عمومیِ کانال خوانده نشد. مطمئن شوید کانال عمومی است و نمایشِ عمومی‌اش فعال است."
        : result.reason === "feed_empty"
          ? "فید پاسخ داده، اما پستی از کانال استخراج نشد؛ همگام‌سازی نیاز به بررسی دارد."
        : result.reason === "source_date_missing"
          ? "تاریخِ منبعِ بعضی پست‌ها مشخص نبود؛ آن پست‌ها ثبت نشدند."
        : result.reason === "dedup_lookup_failed"
          ? "بررسیِ پست‌های موجود ناموفق بود؛ برای جلوگیری از تکرار، ثبت تازه انجام نشد."
        : result.reason === "audit_failed"
          ? "پست‌های تازه ثبت شدند، ولی رسیدِ ثبت بررسی شود."
        : "خطا در ذخیرهٔ پست‌ها.";
    return NextResponse.json({ ...result, error: reason }, { status: 502 });
  }
  return NextResponse.json(result);
}

export async function PATCH(req: NextRequest) {
  const { supabase, error } = await requireAdmin(req);
  if (error) return error;

  let body: { id?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "درخواست نامعتبر." }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ error: "شناسهٔ محتوا الزامی است." }, { status: 400 });

  const { error: rpcError } = await supabase!.rpc("hide_content_item", { p_id: id });
  if (rpcError) {
    console.error("hide_content_item error:", rpcError?.message);
    return NextResponse.json({ error: rpcError?.message ?? "خطا در پنهان‌سازی." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
