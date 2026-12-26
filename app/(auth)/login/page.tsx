"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import GoogleEntry from "@/components/account/GoogleEntry";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

import { accountEntryHref, normalizeReturnPath } from "@/components/account/returnPath";

// The SDK may persist a session before resolving. Keep this document's lease
// until it settles, including across unmounts; a UI deadline is not cancellation.
let signInPending = false;
// A successful full navigation remains terminal until this document unloads.
let signInRedirecting = false;
const pendingMessage = "پاسخ ورود هنوز مشخص نشده است. پایان انتظار این صفحه درخواست را لغو نمی‌کند؛ ممکن است ورود بعداً انجام شود. برای بررسی وضعیت و ادامه، صفحهٔ ورود را دوباره بارگذاری کنید.";

function supabaseError(msg: string): string {
  if (msg.includes("Invalid login credentials")) return "ایمیل یا رمز عبور اشتباه است";
  if (msg.includes("Email not confirmed")) return "لطفاً ابتدا ایمیل خود را تأیید کنید";
  if (msg.includes("Too many requests")) return "تعداد تلاش‌ها زیاد است. لطفاً چند دقیقه صبر کنید";
  return "خطا در ورود. لطفاً دوباره تلاش کنید";
}

function nativeLoginError(error: string | null) {
  switch (error) {
    case "login_missing": return "ایمیل و رمز عبور سایت را وارد کنید.";
    case "login_failed": return "ورود تأیید نشد. ایمیل و رمز عبور سایت را بررسی کنید.";
    case "login_wait": return "لطفاً چند دقیقه صبر کنید و دوباره وارد شوید.";
    case "login_unavailable": return "سرویس ورود پاسخ نداد. کمی بعد دوباره امتحان کنید.";
    default: return "";
  }
}

export default function LoginPage() {
  const searchParams = useSearchParams();
  const returnTo = normalizeReturnPath(searchParams.get("next"), "/dashboard");
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [serverError, setServerError] = useState(() => nativeLoginError(searchParams.get("error")));
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [lateSignedIn, setLateSignedIn] = useState(false);
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const recovery = useRef(false);
  const mounted = useRef(false);
  const waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mounted.current = true;
    if (signInRedirecting) {
      setLoading(true);
      setRedirecting(true);
    } else if (signInPending) {
      recovery.current = true;
      setRecoveryRequired(true);
      setServerError(pendingMessage);
    }
    return () => {
      mounted.current = false;
      if (waitTimer.current !== null) clearTimeout(waitTimer.current);
    };
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mounted.current || signInPending || signInRedirecting || recovery.current) return;
    // Also pick up autofill or typing that happened before hydration.
    const fields = new FormData(e.currentTarget);
    const email = String(fields.get("email") ?? "");
    const password = String(fields.get("password") ?? "");
    let hasError = false;

    if (!email.trim()) { setEmailError("آدرس ایمیل الزامی است"); hasError = true; }
    else setEmailError("");

    if (!password) { setPasswordError("رمز عبور الزامی است"); hasError = true; }
    else setPasswordError("");

    if (hasError) return;

    signInPending = true;
    setLoading(true);
    setServerError("");
    const timer = setTimeout(() => {
      if (!mounted.current) return;
      recovery.current = true;
      setRecoveryRequired(true);
      setLoading(false);
      setServerError(pendingMessage);
    }, 8000);
    waitTimer.current = timer;
    try {
      const supabase = createClient();
      const {error}=await supabase.auth.signInWithPassword({email: email.trim(),password});
      if (!mounted.current) return;
      if (recovery.current) {
        if (!error) {
          setLateSignedIn(true);
          setServerError("");
        }
        return;
      }
      if(error){setServerError(supabaseError(error.message));return;}
      // Full navigation has a visible network result and avoids a silently stalled
      // App Router transition while the protected middleware is unavailable.
      window.location.assign(returnTo);
      signInRedirecting = true;
      setRedirecting(true);
    } catch {
      if (mounted.current && !recovery.current) setServerError("خطا در اتصال. لطفاً دوباره تلاش کنید");
    } finally {
      signInPending = false;
      clearTimeout(timer);
      waitTimer.current = null;
      if (mounted.current && !recovery.current && !signInRedirecting) setLoading(false);
    }
  }

  return (
    <div className="w-full">
      <div>
        <h1 className="font-display text-2xl font-bold mb-3">ورود به حساب کاربری</h1>
        <div>
          <p className="text-sm leading-7 mb-5">ایمیل و رمز عبور حساب خود در این سایت را وارد کنید.</p>
          {searchParams.get('error')==='auth_unavailable' && <p role="alert" className="text-sm leading-7 mb-5" style={{color:'var(--danger)'}}>بررسی نشست در سرور پاسخ نداد. رمز را تغییر ندهید؛ کمی بعد دوباره ورود را امتحان کنید.</p>}
          {searchParams.get('error')==='auth_callback_failed' && <p role="alert" className="text-sm leading-7 mb-5" style={{color:'var(--danger)'}}>تأیید ورود کامل نشد. دوباره از صفحهٔ ورود اقدام کنید؛ اگر مشکل ادامه داشت، با پشتیبانی تماس بگیرید.</p>}
          <GoogleEntry next={returnTo} disabled={loading || redirecting || recoveryRequired} />
          <form action="/auth/password" method="post" onSubmit={handleSubmit} noValidate className="space-y-5">
            <input type="hidden" name="next" value={returnTo} />
            {/* Email */}
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-sm font-bold" style={{ color: "var(--text-2)" }}>
                آدرس ایمیل
                <span className="mr-1" style={{ color: "var(--danger)" }}>*</span>
              </label>
              <input
                id="login-email"
                type="email"
                className="input"
                placeholder="email@example.com"
                name="email"
                autoComplete="username"
                onChange={() => setEmailError("")}
                disabled={loading}
                dir="ltr"
              />
              {emailError && (
                <p className="text-xs" style={{ color: "var(--danger)" }}>{emailError}</p>
              )}
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-sm font-bold" style={{ color: "var(--text-2)" }}>
                رمز عبور
                <span className="mr-1" style={{ color: "var(--danger)" }}>*</span>
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPass ? "text" : "password"}
                  className="input"
                  placeholder="رمز عبور خود را وارد کنید"
                  name="password"
                  autoComplete="current-password"
                  onChange={() => setPasswordError("")}
                  disabled={loading}
                  dir="ltr"
                  style={{ paddingLeft: "2.75rem" }}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((s) => !s)}
                  className="absolute left-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--navy)]"
                  style={{ color: "var(--text-3)" }}
                  aria-label={showPass ? "پنهان کردن رمز عبور" : "نمایش رمز عبور"}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {passwordError && (
                <p className="text-xs" style={{ color: "var(--danger)" }}>{passwordError}</p>
              )}
            </div>

            <div className="text-start -mt-2">
              <Link href="/forgot-password" className="text-sm font-bold" style={{ color: "var(--navy)" }}>
                رمز عبور را فراموش کرده‌اید؟
              </Link>
            </div>

            {serverError && (
              <div
                role="alert"
                className="rounded-xl px-4 py-3 text-sm"
                style={{
                  background: "rgba(185,28,28,0.08)",
                  border: "1px solid rgba(185,28,28,0.25)",
                  color: "var(--danger)",
                }}
              >
                {serverError}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-gold w-full"
              disabled={loading || recoveryRequired}
            >
              {redirecting ? (
                "در حال انتقال..."
              ) : loading ? (
                "در حال ورود..."
              ) : (
                <>
                  <LogIn size={16} />
                  ورود
                </>
              )}
            </button>
            {lateSignedIn && <div role="status">
              <p>ورود شما تأیید شد.</p>
              <a className="btn btn-gold w-full" href={returnTo}>ادامه به حساب کاربری</a>
            </div>}
            {recoveryRequired && !lateSignedIn && (
              <button
                type="button"
                className="btn w-full"
                onClick={() => {
                  mounted.current = false;
                  if (waitTimer.current !== null) clearTimeout(waitTimer.current);
                  window.location.assign(accountEntryHref("/login", returnTo));
                }}
              >
                بارگذاری دوبارهٔ صفحهٔ ورود
              </button>
            )}
          </form>

          <div className="mt-6 text-center text-sm" style={{ color: "var(--text-3)" }}>
            حساب کاربری ندارید؟{" "}
            <Link
              href={accountEntryHref("/register", returnTo)}
              className="font-bold"
              style={{ color: "var(--navy)" }}
            >
              {process.env.NEXT_PUBLIC_OPEN_REGISTRATION === "true" ? "ثبت‌نام کنید" : "عضویت با گوگل یا دعوت‌نامه"}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
