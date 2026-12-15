"use client";

import { Suspense, useState, type FormEvent } from "react";
import GoogleEntry from "@/components/account/GoogleEntry";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Eye, EyeOff, UserPlus, CheckCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { toLatinDigits } from "@/lib/format";
import Logo from "@/components/ui/Logo";
import { accountEntryHref, normalizeReturnPath } from "@/components/account/returnPath";
import { signupAndReturn } from "@/components/account/signupFlow";

interface FormFields {
  full_name: string;
  national_id: string;
  phone: string;
  email: string;
  password: string;
  confirm_password: string;
}

const EMPTY: FormFields = {
  full_name: "",
  national_id: "",
  phone: "",
  email: "",
  password: "",
  confirm_password: "",
};

function validate(f: FormFields): Partial<Record<keyof FormFields, string>> {
  const e: Partial<Record<keyof FormFields, string>> = {};
  if (!f.full_name.trim()) e.full_name = "نام و نام خانوادگی الزامی است";
  if (!/^\d{10}$/.test(f.national_id)) e.national_id = "کد ملی باید ۱۰ رقم باشد";
  if (!/^09\d{9}$/.test(f.phone)) e.phone = "شماره موبایل باید با ۰۹ شروع شده و ۱۱ رقم باشد";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) e.email = "آدرس ایمیل معتبر نیست";
  if (f.password.length < 8) e.password = "رمز عبور باید حداقل ۸ کاراکتر باشد";
  if (f.password !== f.confirm_password) e.confirm_password = "رمز عبور و تکرار آن یکسان نیستند";
  return e;
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<AuthPageFallback label="در حال آماده‌سازی ثبت‌نام..." />}>
      <RegisterPageContent />
    </Suspense>
  );
}

function AuthPageFallback({ label }: { label: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-5" style={{ background: "var(--bg)", color: "var(--text-3)" }}>
      <p className="text-sm" role="status">{label}</p>
    </div>
  );
}

function RegisterPageContent() {
  const searchParams = useSearchParams();
  const returnTo = normalizeReturnPath(searchParams.get("next"), "/dashboard");
  const [fields, setFields] = useState<FormFields>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof FormFields, string>>>({});
  const [serverError, setServerError] = useState("");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const set = (k: keyof FormFields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    // Normalize Persian/Arabic digits to Latin for numeric fields so validation
    // and storage are consistent regardless of the user's keyboard.
    const value =
      k === "national_id" || k === "phone" ? toLatinDigits(e.target.value) : e.target.value;
    setFields((f) => ({ ...f, [k]: value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const errs = validate(fields);
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }

    setLoading(true);
    setServerError("");
    try {
      const supabase = createClient();

      // Metadata is submitted to Auth; persistence requires an installed profile
      // trigger. Never attempt an unauthenticated profile update here.
      const outcome = await signupAndReturn({
        signUp: (values) => supabase.auth.signUp(values),
        returnTo,
        navigate: (destination) => window.location.assign(destination),
        values: {
        email: fields.email,
        password: fields.password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(returnTo)}`,
          data: {
            // SECURITY: role عمداً ارسال نمی‌شود — تریگر handle_new_user همیشه 'user' درج می‌کند
            full_name: fields.full_name,
            national_id: fields.national_id,
            phone: fields.phone,
          },
        },
        },
      });

      if (outcome.status === "error") { setServerError(outcome.message); return; }
      if (outcome.status === "confirmation") setSuccess(true);
    } catch {
      setServerError("خطا در اتصال. لطفاً دوباره تلاش کنید");
    } finally {
      setLoading(false);
    }
  }

  if (process.env.NEXT_PUBLIC_OPEN_REGISTRATION !== "true") return (
    <main className="card-elevated mx-auto max-w-md space-y-5 p-8" dir="rtl">
      <h1 className="font-display text-2xl font-bold">ساخت حساب عضو</h1>
      {process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === "true" && <GoogleEntry next={returnTo} disabled={false} signup />}
      <p>اگر دعوت‌نامه دارید، لینک داخل ایمیل را باز کنید و رمز حساب خود را انتخاب کنید.</p>
      <Link className="btn btn-gold w-full" href={accountEntryHref("/login", returnTo)}>ورود اعضای فعلی</Link>
    </main>
  );
  if (success) {
    return (
      <div
        className="min-h-screen flex items-center justify-center px-5"
        style={{ background: "var(--bg)" }}
      >
        <div className="card-elevated p-10 w-full max-w-md text-center">
          <div
            className="mx-auto mb-5 flex items-center justify-center rounded-2xl"
            style={{ width: 64, height: 64, background: "rgba(21,128,61,0.1)", color: "var(--success)" }}
          >
            <CheckCircle size={32} />
          </div>
          <h2 className="font-display text-2xl font-bold mb-3" style={{ color: "var(--navy-deep)" }}>
            تأیید ایمیل لازم است
          </h2>
          <p className="text-sm leading-7 mb-6" style={{ color: "var(--text-2)" }}>
            برای ادامه، ایمیل باید تأیید شود. صندوق ورودی و پوشهٔ هرزنامه را بررسی کنید؛ اگر پیام تأیید دریافت کردید، پیوند آن را باز کنید.
          </p>
          <Link href={accountEntryHref("/login", returnTo)} className="btn btn-gold w-full">
            رفتن به صفحه ورود
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center px-5 py-10"
      style={{ background: "var(--bg)" }}
    >
      <div className="w-full max-w-lg">
        <div className="text-center mb-8">
          <div className="flex justify-center mb-4">
            <Logo href="/" />
          </div>
          <span className="eyebrow">ایجاد حساب کاربری</span>
          <h1
            className="font-display text-2xl font-bold mt-2"
            style={{ color: "var(--navy-deep)" }}
          >
            ثبت‌نام در پلتفرم
          </h1>
        </div>

        <div className="card-elevated p-8">
          {process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === "true" && <GoogleEntry next={returnTo} disabled={loading} />}
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            {/* full_name */}
            <Field
              label="نام و نام خانوادگی"
              required
              error={errors.full_name}
            >
              <input
                type="text"
                className="input"
                placeholder="علی رضایی"
                value={fields.full_name}
                onChange={set("full_name")}
                disabled={loading}
              />
            </Field>

            {/* national_id */}
            <Field label="کد ملی" required error={errors.national_id}>
              <input
                type="text"
                inputMode="numeric"
                maxLength={10}
                className="input"
                placeholder="۱۲۳۴۵۶۷۸۹۰"
                value={fields.national_id}
                onChange={set("national_id")}
                disabled={loading}
                dir="ltr"
              />
            </Field>

            {/* phone */}
            <Field label="شماره موبایل" required error={errors.phone}>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={11}
                className="input"
                placeholder="09121234567"
                value={fields.phone}
                onChange={set("phone")}
                disabled={loading}
                dir="ltr"
              />
            </Field>

            {/* email */}
            <Field label="آدرس ایمیل" required error={errors.email}>
              <input
                type="email"
                className="input"
                placeholder="email@example.com"
                value={fields.email}
                onChange={set("email")}
                disabled={loading}
                dir="ltr"
              />
            </Field>

            {/* password */}
            <Field label="رمز عبور" required error={errors.password}>
              <div className="relative">
                <input
                  type={showPass ? "text" : "password"}
                  className="input"
                  placeholder="حداقل ۸ کاراکتر"
                  value={fields.password}
                  onChange={set("password")}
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
            </Field>

            {/* confirm_password */}
            <Field label="تکرار رمز عبور" required error={errors.confirm_password}>
              <div className="relative">
                <input
                  type={showConfirm ? "text" : "password"}
                  className="input"
                  placeholder="رمز عبور را تکرار کنید"
                  value={fields.confirm_password}
                  onChange={set("confirm_password")}
                  disabled={loading}
                  dir="ltr"
                  style={{ paddingLeft: "2.75rem" }}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((s) => !s)}
                  className="absolute left-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--navy)]"
                  style={{ color: "var(--text-3)" }}
                  aria-label={showConfirm ? "پنهان کردن تکرار رمز" : "نمایش تکرار رمز"}
                >
                  {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>

            {serverError && (
              <div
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
              disabled={loading}
            >
              {loading ? (
                "در حال ثبت‌نام..."
              ) : (
                <>
                  <UserPlus size={16} />
                  ایجاد حساب کاربری
                </>
              )}
            </button>
          </form>

          <div className="mt-6 text-center text-sm" style={{ color: "var(--text-3)" }}>
            قبلاً ثبت‌نام کرده‌اید؟{" "}
            <Link
              href={accountEntryHref("/login", returnTo)}
              className="font-bold"
              style={{ color: "var(--navy)" }}
            >
              وارد شوید
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block">
        <span className="block text-sm font-bold mb-1.5" style={{ color: "var(--text-2)" }}>
          {label}
          {required && (
            <span className="mr-1" style={{ color: "var(--danger)" }}>*</span>
          )}
        </span>
        {children}
      </label>
      {error && (
        <p className="text-xs" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
