import { isAmendmentTitle } from "./filing-publication";
import { documentRef, issuerKey, selectPoint, titleDate, type SalesFiling, type SalesNotice } from "./monthly-sales-screen";
import { monthlyPages } from "./monthly-stored-history";
import { fetchFundamentalRows } from "./read-transport";
import type { CodalRow } from "./supabase";
import type { CodalN30Data, SymbolFundamentals } from "./types";

type NoticeReview = NonNullable<SymbolFundamentals["monthlyNoticeReview"]>;

function salesFiling(row: CodalRow): SalesFiling {
  const d = row.data as CodalN30Data;
  return { id: row.id, symbol: row.symbol, title: row.title ?? "", source_url: row.source_url ?? "",
    storedPeriod: row.period_end ?? "", reportPeriod: d.period_end, reportSymbol: d.symbol,
    amount: d.period_total_amount, unit: d.unit ?? null, measure: d.monthly_measure ?? null,
    months: String(row.raw?.period_months ?? ""), parser: String(row.raw?.parser_version ?? 1),
    publicationDate: row.raw?.date_publish ?? null, publicationTime: row.raw?.time_publish ?? null,
    captured_at: row.captured_at ?? null };
}

function productSales(row: CodalRow) {
  return row.report_kind === "ن-۳۰" && (row.data.monthly_measure === "sales" ||
    (!row.data.monthly_measure && documentRef(row.source_url ?? "")?.template === "0"));
}

// Reconcile product sales before computing cards, product rows or charts. Other
// monthly measures have their own issuer templates and retain their normal reader.
export function reconcileDossierMonthly(symbol: string, rows: CodalRow[], feed: SalesNotice[]) {
  const monthly = rows.filter(row => row.report_kind === "ن-۳۰");
  const notices = feed.filter(n => issuerKey(n.symbol) === issuerKey(symbol));
  const reviewed: NoticeReview["periods"] = [];
  const omit = new Set<number>();
  const periodOf = (row: CodalRow) => row.data.period_end?.replaceAll("/", "-").slice(0, 7);
  for (const period of new Set(monthly.map(periodOf))) {
    if (!period) continue;
    const reports = monthly.filter(row => periodOf(row) === period);
    const relevant = notices.filter(n => titleDate(n.title)?.slice(0, 7) === period);
    if (!reports.some(productSales)) continue;
    // Keep unit-review diagnostics and legacy period selection for undisputed filings.
    const serials = new Set(reports.map(row => documentRef(row.source_url ?? "")?.serial));
    const outstanding = relevant.filter(n => {
      const ref = documentRef(n.link);
      return !ref || !serials.has(ref.serial);
    });
    if (!outstanding.length && !relevant.some(n => isAmendmentTitle(n.title)) && !reports.some(r => isAmendmentTitle(r.title))) continue;
    const choice = selectPoint(period, reports.map(salesFiling), relevant);
    for (const row of reports) if (row.id !== choice.point?.reportId) omit.add(row.id);
    if (!choice.point) {
      const sources = [...new Set((outstanding.length ? outstanding : relevant).map(n => documentRef(n.link)?.url).filter((u): u is string => !!u))];
      if (!sources.length) {
        for (const row of reports) {
          const url = documentRef(row.source_url ?? "")?.url;
          if (url && !sources.includes(url)) sources.push(url);
        }
      }
      reviewed.push({ period, reason: choice.reason!, sources });
    }
  }
  return { rows: rows.filter(row => !omit.has(row.id)), review: reviewed.length ? { periods: reviewed } : undefined };
}

export async function readDossierMonthlyNotices(symbol: string, rows: CodalRow[], db: {url: string; anon: string}):
  Promise<{rows: CodalRow[]; review?: NoticeReview}> {
  const filters = new URLSearchParams({select:"id,symbol,title,link", symbol:"eq."+symbol, category:"eq.ماهانه"});
  try {
    const deadline = AbortSignal.timeout(6000);
    const notices = await monthlyPages<SalesNotice & {id: number}>(async <T>(table: string, query: URLSearchParams) => {
      const response = await fetchFundamentalRows(db.url+"/rest/v1/"+table+"?"+query,
        {apikey:db.anon, Authorization:"Bearer "+db.anon}, (url, init) => fetch(url, {
          ...init, signal: AbortSignal.any([deadline, init!.signal!]),
        }));
      if (!response.ok) throw new Error("Monthly notices unavailable");
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error("Invalid monthly notice response");
      return data as T[];
    }, "codal_feed", filters);
    return reconcileDossierMonthly(symbol, rows, notices);
  } catch {
    return { rows: rows.filter(row => !productSales(row)), review: {unavailable:true, periods:[]} };
  }
}
