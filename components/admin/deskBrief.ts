import type { ArashDeskData } from "@/lib/desk/workspace-model";
import type { DeskObservation } from "@/lib/core/marketDesk";
import type { DeskBrief } from "./DeskFrontPage";
import { toPersianDigits } from "@/lib/format";

// Only existing, authorized desk reads. A snapshot timestamp is never a due date.
export function deskBrief(data: ArashDeskData, alert?: DeskObservation, signal?: DeskObservation): DeskBrief {
  const { availability, data: market } = data.market;
  const indices = market?.indices;
  const sourceTime = indices?.date
    ? toPersianDigits([indices.date, indices.time || "ساعت نامعلوم"].join(" · "))
    : "نامعلوم";
  const issue = !market ? "دادهٔ بازار در دسترس نیست"
    : ["timeout", "error", "stale"].includes(availability.state) ? "دریافت تازهٔ بازار تأیید نشد"
    : !indices?.date || !indices.time || !Number.isFinite(indices.total) || !Number.isFinite(indices.equalWeight)
    ? "مقدار یا زمان شاخص‌ها ناقص است"
    : availability.state !== "ready" || (availability.families && availability.families.indices.state !== "ready")
    ? "کیفیت دادهٔ بازار نیاز به بررسی دارد" : null;
  const disruption = issue
    ?? (data.reports.state === "unavailable" ? "دریافت گزارش‌های کدال ناموفق بود"
      : data.chart.state === "unavailable" ? "تاریخچهٔ شاخص در دسترس نیست"
      : data.research.unavailableReason ? "خواندن پیش‌نویس‌ها ناموفق بود"
      : data.research.invalidCount ? "برخی پیش‌نویس‌ها معتبر نیستند" : null);
  const base = { sourceTime, due: "ثبت نشده", disruption: disruption ?? alert?.headline ?? null,
    uncertainMarket: Boolean(issue) };
  if (disruption) return { ...base,
    title: issue ? "اعتبار داده را بررسی کنید" : "علت اختلال را بررسی کنید",
    reason: issue ? "پیش از تحلیل، زمان و پوشش منابع بازار را کنترل کنید." : "یکی از منابع میز به‌روز نشد.",
    action: "بررسی منابع", href: "/admin/health" };
  const top = alert ?? signal;
  if (top) return { ...base, title: `بررسی ${top.symbol}`, reason: top.headline,
    action: "مشاهدهٔ نماد", href: `/symbol/${encodeURIComponent(top.symbol)}` };
  if (data.research.drafts.length) return { ...base,
    title: "پیش‌نویس پژوهش را مرور کنید", reason: "پیش‌نویس ثبت‌شده برای بررسی در دسترس است.",
    action: "مشاهدهٔ پژوهش", href: "/admin/agents" };
  return { ...base, title: "اولویت تصمیم نامعلوم است",
    reason: "از داده‌های فعلی نمی‌توان اقدام مشخصی تعیین کرد.", action: "مرور کاربرگ", href: "/admin/research" };
}
