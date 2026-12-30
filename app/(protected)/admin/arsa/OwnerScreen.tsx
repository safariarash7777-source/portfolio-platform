"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";

export default function OwnerScreen({ subject, children }: { subject: string; children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hide = () => { if (root.current) root.current.hidden = true; };
    const recheck = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    const { data } = createClient().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || (session && session.user.id !== subject) || event === "USER_UPDATED") {
        hide();
        setClosed(true);
      }
    });
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", recheck);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", recheck);
    };
  }, [subject]);
  if (closed) return <p role="status">نشست این صفحه پایان یافت. <a className="btn btn-primary" href="/login?next=%2Fadmin%2Farsa">ورود دوباره</a></p>;
  return <div ref={root}>{children}</div>;
}
