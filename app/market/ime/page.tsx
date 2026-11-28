import Link from "next/link";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";
import { pageMetadata } from "@/lib/metadata";

export const dynamic = "force-dynamic";
export const metadata = pageMetadata({ title: "بورس کالا", description: "گواهی‌های سپرده و معاملات بازار فیزیکی بورس کالا با تاریخ معامله", path: "/market/ime" });

const feeds = {
  certificates: { table: "ime_certificate_history", day: "trade_date", fields: "contract_code,title,last_toman,volume" },
  physical: { table: "ime_physical_trades", day: "trade_jdate", fields: "symbol_code,commodity_name,producer,volume_contract,unit" },
} as const;
type Feed = keyof typeof feeds;
type Row = Record<string, unknown>;

async function latest(feed: Feed) {
  const {table, day, fields} = feeds[feed];
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!key || !base) return null;
  const query = new URLSearchParams({ select: `id,${day},${fields}`, order: day + ".desc,id.asc", limit: "101", [day]: "not.is.null" });
  try {
    const res = await fetch(`${base.replace(/\/$/,"")}/rest/v1/${table}?${query}`, {
      headers: {apikey:key, Authorization:"Bearer "+key}, redirect:"error",
      signal:AbortSignal.timeout(10000), next:{revalidate:300},
    });
    if (!res.ok) return null;
    const rows: Row[] = await res.json();
    if (!Array.isArray(rows) || !rows.every(r => r && Number.isSafeInteger(r.id) && typeof r[day] === "string")) return null;
    const date = rows[0]?.[day] as string | undefined;
    const sameDay = rows.filter(row => row[day] === date);
    return { date, rows: sameDay.slice(0,100), truncated:sameDay.length > 100 };
  } catch { return null; }
}

const number = new Intl.NumberFormat("fa-IR", {maximumFractionDigits:4});
const calendar = new Intl.DateTimeFormat("fa-IR", {timeZone:"UTC",dateStyle:"long"});
function text(v:unknown) { return typeof v === "string" && v.trim() ? v : "—"; }
function amount(v:unknown) { return typeof v === "number" && Number.isFinite(v) ? number.format(v) : "—"; }

function Board({feed, result}: {feed:Feed; result:Awaited<ReturnType<typeof latest>>}) {
  const cert = feed === "certificates";
  const columns = cert ? ["قرارداد","گواهی سپرده","آخرین قیمت (تومان)","حجم معامله"] : ["نماد کالا","کالا","تولیدکننده","حجم قرارداد","واحد"];
  const date = result?.date;
  const day = date && (cert ? calendar.format(new Date(date+"T12:00:00Z")) : date.replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]));
  return <section className="card space-y-3 p-4">
    <h2 className="text-lg font-bold">{cert ? "گواهی سپرده کالایی" : "معاملات بازار فیزیکی"}</h2>
    {!result ? <p role="status">خواندن دادهٔ ذخیره‌شده ممکن نشد.</p> : !day ? <p>هنوز معامله‌ای در این بخش ثبت نشده است.</p> : <>
      <p>آخرین روز ثبت‌شده · {day} · {result.truncated ? "۱۰۰ ردیف نخست" : number.format(result.rows.length)+" ردیف"}</p>
      <div className="max-h-96 overflow-auto"><table className="w-full text-start text-sm"><thead className="sticky top-0" style={{background:"var(--surface)"}}><tr>{columns.map(h=><th key={h} scope="col" className="whitespace-nowrap p-2 text-start">{h}</th>)}</tr></thead>
        <tbody>{result.rows.map(r=><tr key={String(r.id)} className="border-t">
          {(cert ? [text(r.contract_code),text(r.title),amount(r.last_toman),amount(r.volume)] :
            [text(r.symbol_code),text(r.commodity_name),text(r.producer),amount(r.volume_contract),text(r.unit)])
            .map((v,i)=><td className="whitespace-nowrap p-2" key={columns[i]}>{v}</td>)}
        </tr>)}</tbody></table></div>
    </>}
  </section>;
}
export default async function ImePage() {
  const [certificates, physical] = await Promise.all([latest("certificates"),latest("physical")]);
  return <><Navbar/><main dir="rtl" className="mx-auto min-h-screen max-w-6xl space-y-5 px-4 py-8">
    <Link href="/market" className="text-sm underline">بازگشت به میز بازار</Link>
    <h1 className="font-display text-3xl font-bold">بورس کالا</h1>
    <Board feed="certificates" result={certificates}/><Board feed="physical" result={physical}/>
  </main><Footer/></>;
}
