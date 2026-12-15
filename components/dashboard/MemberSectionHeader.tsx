import React, { type ReactNode } from "react";
import Link from "next/link";
import { BookOpen, PieChart, Goal, LayoutDashboard, MessagesSquare } from "lucide-react";

const destinations = [
  { path: "/dashboard", label: "خلاصهٔ پرونده", icon: LayoutDashboard },
  { path: "/dashboard/holdings", label: "دارایی و بدهی", icon: PieChart },
  { path: "/dashboard/cashflow", label: "جریان نقد", icon: BookOpen },
  { path: "/dashboard/goals", label: "هدف‌های مالی", icon: Goal },
  { path: "/dashboard/consultation", label: "مشاوره", icon: MessagesSquare },
] as const;

type Path = (typeof destinations)[number]["path"];

export default function MemberSectionHeader({ current, children }: { current: Path; children: ReactNode }) {
  const pilot = process.env.NEXT_PUBLIC_PILOT_562 === "isolated";
  const visible = destinations.filter(item => !pilot || item.path !== "/dashboard/goals");
  return <div className="member-section-head">
    <header className="member-section-title">{children}</header>
    <nav aria-label="مسیرهای مالی عضو" className="member-section-tabs">
      {visible.map(({ path, label, icon: Icon }) => <Link key={path} href={pilot && path === "/dashboard/consultation" ? "/dashboard#care" : path}
        aria-current={path === current ? "page" : undefined}>
        <Icon size={17} aria-hidden="true" /><span>{label}</span>
      </Link>)}
    </nav>
  </div>;
}
