export default function GoogleEntry({ next, disabled }: { next: string; disabled: boolean }) {
  if (process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN !== "true") return null;
  return (
    <a
      href={disabled ? undefined : `/auth/google?next=${encodeURIComponent(next)}`}
      rel="nofollow"
      aria-disabled={disabled}
      className="btn w-full mb-5"
      style={{ background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)" }}
    >
      ادامه با Google
    </a>
  );
}
