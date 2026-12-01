export function isAmendmentTitle(title: string | null | undefined): boolean {
  if (!title) return false;
  const norm = String(title).replace(/[يى]/g, "ی").replace(/ك/g, "ک");
  return norm.includes("اصلاحیه");
}

/**
 * زمانِ انتشار در کدال به شکلِ قابلِ مقایسهٔ رشته‌ای — «1404/04/13 15:14:40».
 *
 * `published_at`ِ جدول برای همهٔ ردیف‌ها تهی است (B-045)، ولی خودِ کدال زمانِ
 * انتشار را در `raw.date_publish` و `raw.time_publish` داده و رله نگهش داشته.
 * اندازه‌گیریِ ۱۴۰۵/۰۶/۳۱: هر ۳٬۵۵۳ ردیفِ ن-۱۰ هر دو را دارند و همه به همین
 * شکلِ ثابت‌عرض‌اند، پس مقایسهٔ رشته‌ای همان مقایسهٔ زمانی است.
 *
 * شکلِ نامعتبر یا ناقص → `null`. تاریخِ حدسی ساخته نمی‌شود (قاعدهٔ D2)، و
 * «ندانستن» به تصمیمِ بعدی واگذار می‌شود، نه به یک عددِ ساختگی.
 */
export function publishKey(row: { raw?: { date_publish?: string | null; time_publish?: string | null } | null }): string | null {
  const toLatin = (s: unknown) =>
    String(s ?? "").trim().replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660));
  const d = toLatin(row.raw?.date_publish);
  const t = toLatin(row.raw?.time_publish);
  if (!/^1[34]\d{2}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(d)) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t)) return null;
  return `${d} ${t}`;
}
