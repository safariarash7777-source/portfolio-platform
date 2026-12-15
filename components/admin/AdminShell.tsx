"use client";

import "./AdminShell.css";
import "@/components/dashboard/private-workspace.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Telescope,
  PieChart,
  CreditCard,
  Mail,
  LineChart,
  Landmark,
  Bell,
  NotebookPen,
  ClipboardCheck,
  Inbox,
  Sparkles,
  Video,
  LogOut,
  Menu,
  X,
  Activity,
  CalendarDays,
  Bot,
  BookOpen,
  Settings2,
} from "lucide-react";
import MemberLogout from "@/components/dashboard/MemberLogout";
import Logo from "@/components/ui/Logo";
import { createClient } from "@/lib/supabase/client";

type NavItem = {
  key: string;
  label: string;
  href?: string;
  icon: ReactNode;
  soon?: boolean;
};

type NavGroup = {
  key: "daily" | "intelligence" | "business" | "operations";
  label: string;
  items: NavItem[];
};

/**
 * یک مقصدِ روزانه و سه گروهِ پشتیبان. مسیرها حذف نشده‌اند؛ فقط از یک فهرستِ
 * تخت و بی‌اولویت به سلسله‌مراتبِ کاری تبدیل شده‌اند.
 */
const NAV_GROUPS: NavGroup[] = [
  {
    key: "daily",
    label: "شروع روز",
    items: [
      { key: "desk", label: "میز فرماندهی آرش", href: "/admin/desk", icon: <CalendarDays size={18} /> },
    ],
  },
  {
    key: "intelligence",
    label: "تحلیل و پژوهش",
    items: [
      { key: "research", label: "کاربرگ تحلیل", href: "/admin/research", icon: <BookOpen size={18} /> },
      { key: "agents", label: "ایجنت‌های پژوهش", href: "/admin/agents", icon: <Bot size={18} /> },
      { key: "intelligence", label: "گردش هوشمندی دستی", href: "/admin/intelligence", icon: <Telescope size={18} /> },
      { key: "market", label: "رادار بازار", href: "/admin/radar", icon: <LineChart size={18} /> },
      { key: "fx", label: "موتور ارز", href: "/admin/fx", icon: <Landmark size={18} /> },
      { key: "analyses", label: "کارنامه", href: "/admin/analyses", icon: <ClipboardCheck size={18} /> },
      { key: "drafts", label: "نامزدهای موتور", href: "/admin/drafts", icon: <Inbox size={18} /> },
      { key: "notes", label: "یادداشت بازار", href: "/admin/notes", icon: <NotebookPen size={18} /> },
      { key: "content", label: "هاب محتوا", href: "/admin/content", icon: <Sparkles size={18} /> },
    ],
  },
  {
    key: "business",
    label: "مشتری و درآمد",
    items: [
      { key: "users", label: "کاربران", href: "/admin/users", icon: <Users size={18} /> },
      { key: "consultation", label: "میز مشاوره و تأیید", href: "/admin/consultation", icon: <ClipboardCheck size={18} /> },
      { key: "portfolio", label: "پرتفوی‌ها", href: "/admin/manage?tab=portfolio", icon: <PieChart size={18} /> },
      { key: "payments", label: "پرداخت‌ها", href: "/admin/manage?tab=payments", icon: <CreditCard size={18} /> },
      { key: "waitlist", label: "لیست انتظار", href: "/admin/manage?tab=waitlist", icon: <Mail size={18} /> },
      { key: "services", label: "محصولات و خدمات", href: "/admin/services", icon: <BookOpen size={18} /> },
      { key: "webinars", label: "وبینارها", href: "/admin/webinars", icon: <Video size={18} /> },
    ],
  },
  {
    key: "operations",
    label: "عملیات سامانه",
    items: [
      { key: "appearance", label: "چیدمان سایت", href: "/admin/appearance", icon: <Settings2 size={18} /> },
      { key: "dashboard", label: "نمای مدیریتی", href: "/admin/overview", icon: <LayoutDashboard size={18} /> },
      { key: "news", label: "اطلاعیه‌ها", href: "/admin/announcements", icon: <Bell size={18} /> },
      { key: "health", label: "سلامت سامانه", href: "/admin/health", icon: <Activity size={18} /> },
    ],
  },
];

export default function AdminShell({
  services = false,
  userEmail,
  children,
}: {
  services?: boolean;
  userEmail: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = drawer.current;
    if (!el) return;
    if (!el.open) el.showModal();
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeWide = () => { if (desktop.matches && el.open) el.close(); };
    desktop.addEventListener("change", closeWide);
    closeWide();
    return () => { desktop.removeEventListener("change", closeWide); };
  }, [open]);
  const closeDrawer = () => { drawer.current?.close(); };
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const tab = searchParams.get("tab") ?? "users";

  const isActive = (item: NavItem) => {
    if (item.soon) return false;
    if (item.key === "dashboard") return pathname.startsWith("/admin/overview");
    if (item.key === "desk") return pathname.startsWith("/admin/desk");
    if (item.key === "consultation") return pathname.startsWith("/admin/consultation");
    if (item.key === "research") return pathname.startsWith("/admin/research");
    if (item.key === "agents") return pathname.startsWith("/admin/agents");
    if (item.key === "drafts") return pathname.startsWith("/admin/drafts");
    if (item.key === "intelligence") return pathname.startsWith("/admin/intelligence");
    if (item.key === "health") return pathname.startsWith("/admin/health");
    if (item.key === "appearance") return pathname.startsWith("/admin/appearance");
    if (item.key === "users") return pathname.startsWith("/admin/users");
    if (item.key === "news") return pathname.startsWith("/admin/announcements");
    if (item.key === "notes") return pathname.startsWith("/admin/notes");
    if (item.key === "analyses") return pathname.startsWith("/admin/analyses");
    if (item.key === "content") return pathname.startsWith("/admin/content");
    if (item.key === "services") return pathname === "/admin/services";
    if (item.key === "webinars") return pathname.startsWith("/admin/webinars");
    if (item.key === "market") return pathname.startsWith("/admin/radar");
    if (item.key === "fx") return pathname.startsWith("/admin/fx");
    if (pathname.startsWith("/admin/manage")) {
      if (item.key === "portfolio") return tab === "portfolio";
      if (item.key === "payments") return tab === "payments";
      if (item.key === "waitlist") return tab === "waitlist";
    }
    return false;
  };

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/");
    router.refresh();
  };

  // Only service management is routed in the isolated preview.
  // Keep the full menu available in every other environment.
  const isolated = process.env.NEXT_PUBLIC_PILOT_562 === "isolated";
  const navGroups: NavGroup[] = isolated
    ? NAV_GROUPS.map(group => ({
        ...group,
        label: "پیش‌نمایش خصوصی",
        items: group.items.filter(item => services && item.key === "services"),
      })).filter(group => group.items.length > 0)
    : NAV_GROUPS;

  const NavList = () => (
    <nav aria-label="ناوبری مدیریت" className="space-y-5">
      {navGroups.map((group) => (
        <div key={group.key}>
          <p className="mb-1.5 px-3 text-[10px] font-bold" style={{ color: "var(--text-3)" }}>
            {group.label}
          </p>
          <div className="flex flex-col gap-1">
            {group.items.map((item) => {
              if(item.key==="services"&&!services)return null;
              const active = isActive(item);
              if (item.soon) {
                return (
                  <div
                    key={item.key}
                    className="flex min-h-11 cursor-not-allowed items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium"
                    style={{ color: "var(--text-3)" }}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                    <span
                      className="mr-auto rounded-full px-2 py-0.5 text-[10px] font-bold"
                      style={{ background: "var(--surface-2)", color: "var(--text-3)" }}
                    >
                      به‌زودی
                    </span>
                  </div>
                );
              }
              return (
                <Link
                  key={item.key}
                  href={item.href!}
                  onClick={closeDrawer}
                  aria-current={active ? "page" : undefined}
                  className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2"
                  style={{
                    background: active ? "var(--navy-deep)" : "transparent",
                    color: active ? "var(--text-on-navy)" : "var(--text-2)",
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const SidebarInner = () => (
    <>
      <div className="px-3 py-5">
        <Logo size={40} showText textVariant="navy" />
        <p className="admin-work-caption">{isolated ? "مدیریت خدمات آزمایشی" : "فضای مدیریت"}</p>
      </div>
      <div className="flex-1 px-3 overflow-y-auto">
        <NavList />
      </div>
      <div className="px-3 py-4 border-t" style={{ borderColor: "var(--line)" }}>
        <p className="px-3 mb-2 text-[11px] truncate" dir="ltr" style={{ color: "var(--text-3)" }}>
          {userEmail}
        </p>
        {isolated ? <MemberLogout /> : <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors"
          style={{ color: "var(--danger)" }}
        >
          <LogOut size={18} />
          خروج از حساب
        </button>}
      </div>
    </>
  );

  return (
    <div className="admin-work-shell min-h-screen" dir="rtl" style={{ background: "var(--bg)" }}>
      {/* Mobile top bar */}
      <div
        className="lg:hidden sticky top-0 z-40 flex items-center justify-between px-4 h-16 border-b"
        style={{ background: "var(--surface)", borderColor: "var(--line)" }}
      >
        <button
          type="button"
          ref={trigger}
          aria-controls="admin-work-drawer"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          aria-label="باز کردن منو"
          className="btn btn-ghost"
          style={{ padding: "0.5rem" }}
        >
          <Menu size={20} />
        </button>
        <Logo size={34} showText textVariant="navy" />
      </div>

      <div className="lg:flex">
        {/* Desktop sidebar (right in RTL) */}
        <aside
          className="hidden lg:flex lg:flex-col w-64 shrink-0 sticky top-0 h-screen border-l"
          style={{ background: "var(--surface)", borderColor: "var(--line)" }}
        >
          <SidebarInner />
        </aside>

        {/* Main content */}
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 px-4 py-5 sm:px-5 lg:px-8 lg:py-8">{children}</main>
      </div>

      {/* Mobile drawer */}
      <dialog id="admin-work-drawer" ref={drawer} className="admin-work-drawer" aria-label="منوی مدیریت"
        onClose={() => {
          setOpen(false);
          if (trigger.current?.getClientRects().length) trigger.current.focus();
        }}
        onClick={event => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX >= bounds.right || event.clientY < bounds.top || event.clientY >= bounds.bottom) closeDrawer();
        }}>
        <div className="flex justify-end px-3 pt-3">
          <button type="button" onClick={closeDrawer} aria-label="بستن منو" className="btn btn-ghost min-h-11 min-w-11"><X size={20} /></button>
        </div>
        <SidebarInner />
      </dialog>
    </div>
  );
}
