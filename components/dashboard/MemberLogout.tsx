"use client";
import { useState } from "react";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export default function MemberLogout() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function logout() {
    setBusy(true);
    setError(false);
    try {
      const result = await createClient().auth.signOut();
      if (result.error) throw result.error;
      window.location.replace("/login");
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  return <div><button type="button" className="btn btn-outline" onClick={logout} disabled={busy}>
    <LogOut size={14} aria-hidden />{busy ? "در حال خروج…" : "خروج"}
  </button>{error && <p role="alert">خروج تأیید نشد. دوباره تلاش کنید.</p>}</div>;
}
