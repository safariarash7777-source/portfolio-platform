export default function GoogleEntry({ next, disabled }: { next: string; disabled: boolean }) {
  if (process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN !== "true") return null;
  return <form action="/auth/google" method="post" className="mb-5">
    <input type="hidden" name="next" value={next} />
    <button type="submit" className="btn btn-outline w-full" disabled={disabled}>ادامه با Google</button>
  </form>;
}
