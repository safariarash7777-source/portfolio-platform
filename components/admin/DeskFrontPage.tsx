import Link from "next/link";
import { ArrowLeft, ClipboardCheck, Radio, AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import s from "./DeskFrontPage.module.css";

export interface DeskBrief {
  uncertainMarket: boolean;
  title: string;
  reason: string;
  due: string;
  href: string;
  action: string;
  sourceTime: string;
  disruption: string | null;
}

export default function DeskFrontPage({ observedAt, quality, controls, brief }: {
  observedAt: string; quality: string; controls: ReactNode; brief: DeskBrief;
}) {
  return <div className={`dos ${s.front}`} dir="rtl">
    <header className={s.mast}>
      <h1>میز آرش</h1>
      <div className={s.controls}>{controls}</div>
    </header>
    <div className={s.spread}>
      <section className={s.lead} aria-labelledby="desk-read-title">
        <div className={s.slug}><ClipboardCheck size={17} aria-hidden /> اولویت بررسی</div>
        <h2 id="desk-read-title">{brief.title}</h2>
        <p>{brief.reason}</p>
        <div className={s.linkRow}>
          <span>موعد · {brief.due}</span>
          <Link prefetch={false} href={brief.href} className={s.primary}>{brief.action} <ArrowLeft size={15} aria-hidden /></Link>
        </div>
      </section>
      <section className={s.review} aria-labelledby="desk-source-title">
        <div className={s.slug}><Radio size={17} aria-hidden /> وضعیت بازار</div>
        <h2 id="desk-source-title">{quality}</h2>
        <p>زمان منبع شاخص‌ها · {brief.sourceTime}</p>
        {brief.disruption && <div className={s.fault}><AlertTriangle size={16} aria-hidden />{brief.disruption}</div>}
      </section>
    </div>
    <nav className={s.edition} aria-label="دسترسی‌های میز">
      <Link prefetch={false} href="/admin/research">کاربرگ تحلیل</Link>
      <Link prefetch={false} href="/admin/consultation">میز مشاوره</Link>
      <Link prefetch={false} href="/symbol/فولاد#fundamental">میان‌بر فولاد</Link>
      <Link prefetch={false} href="/admin/overview">آمار سامانه</Link>
      <span>خواندن صفحه: {observedAt}</span>
    </nav>
  </div>;
}
