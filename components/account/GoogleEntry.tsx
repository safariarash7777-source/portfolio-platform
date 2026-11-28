export default function GoogleEntry({ next, disabled, signup = false }: { next: string; disabled: boolean; signup?: boolean }) {
  const available = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === "true";
  const inactive = disabled || !available;
  return (
    <a
      href={inactive ? undefined : `/auth/google?next=${encodeURIComponent(next)}`}
      rel="nofollow"
      aria-disabled={inactive}
      className="btn w-full mb-5"
      style={{ background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)" }}
    >
      <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
        <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.1v5.1h6.6c3.9-3.6 6.1-8.8 6.1-14.9Z"/>
        <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.6l-6.6-5.1c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20.4 20.4 0 0 0 24 44Z"/>
        <path fill="#FBBC05" d="M12.6 27.8a12.1 12.1 0 0 1 0-7.6v-5.3H5.8a20 20 0 0 0 0 18.2Z"/>
        <path fill="#EA4335" d="M24 11.8c3 0 5.7 1 7.8 3.1l5.9-5.8A19.8 19.8 0 0 0 24 4 20.4 20.4 0 0 0 5.8 14.9l6.8 5.3c1.6-4.8 6.1-8.4 11.4-8.4Z"/>
      </svg>
      {signup ? "ثبت‌نام با گوگل" : "ورود با گوگل"}{!available && " · موقتاً غیرفعال"}
    </a>
  );
}
