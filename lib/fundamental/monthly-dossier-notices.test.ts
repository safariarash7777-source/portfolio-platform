import test from "node:test";
import assert from "node:assert/strict";
import { readFundamentalsFromSupabase, type CodalRow } from "./supabase";
import { buildMonthlySales } from "../core/monthlyReport";
import { buildFundamentalCard } from "../core/fundamentalCard";
import { jalaliYmdToGregorian } from "../core/jalali";

const original = "https://codal.ir/Reports/Decision.aspx?LetterSerial=original&rt=0&let=58";
const amendment = original.replace("original", "amendment");
const period = "1405-08-30";
const symbol = "نخریس";
function filing(id: number, end: string, url: string, amount: number, amended = false): CodalRow {
  return { id,symbol,source_url:url,period_end:jalaliYmdToGregorian(end),report_kind:"ن-۳۰",
    title:"گزارش فعالیت ماهانه دوره ۱ ماهه منتهی به "+end+(amended ? " (اصلاحیه)" : ""),
    raw:{parser_version:2,period_months:1,date_publish:"1405/09/05"}, data:{
      symbol,report_kind:"ن-۳۰",period_end:end,period_total_amount:amount,fy_cumulative_amount:null,
      products:[],unit:"میلیون ریال",fiscal_year:1405,
    } };
}
test("a newly announced Aban amendment withholds just the original month throughout the routed dossier, and returns after processing", async () => {
  const savedFetch = globalThis.fetch;
  const savedClock = Date.now;
  try {
    const rows = [filing(1, period, original, 2557358), filing(2,"1405-07-30",original.replace("original","mehr"),3013921)];
    const notice = {id: 20,symbol,title:"گزارش فعالیت ماهانه دوره 1 ماهه منتهی به  1405/08/30(اصلاحیه)",link:amendment};
    let noticeUnavailable = false;
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/codal_feed")) {
        assert.equal(url.searchParams.get("symbol"), "eq."+symbol);
        if (noticeUnavailable) return new Response(null, {status:503});
        return Response.json(url.searchParams.get("select") === "id" ? [{id:20}] : [notice]);
      }
      return Response.json(url.searchParams.get("report_kind") === "eq.ن-۳۰" ? rows : []);
    };
    const read = (key: string) => readFundamentalsFromSupabase(symbol,{reconcileMonthlyNotices:true,environment:{
      NEXT_PUBLIC_SUPABASE_URL:"https://synthetic.invalid",NEXT_PUBLIC_SUPABASE_ANON_KEY:key,
    }});
    const pending = await read("test-a");
    assert.deepEqual(pending.data?.monthlyNoticeReview?.periods,[{period:"1405-08",reason:"اطلاعیهٔ این دوره هنوز تطبیق و پردازش نشده است",sources:[amendment]}]);
    const usable = pending.data!.n30!.data;
    assert.deepEqual(usable.map(r => r.period_end), ["1405-07-30"]);
    assert.equal(buildFundamentalCard(symbol,usable).latestMonth,"1405-07");
    assert.equal(buildMonthlySales(usable)?.currentMonths.filter(m => m.amount !== null).length, 1);
    noticeUnavailable=true;
    const later = Date.now()+61000;
    Date.now=()=>later;
    const interrupted=await read("test-a");
    assert.equal(interrupted.data?.monthlyNoticeReview?.unavailable,true);
    assert.deepEqual(interrupted.data?.n30?.data.map(r=>r.period_end), ["1405-07-30"]);
    assert.deepEqual(interrupted.data?.monthlyNoticeReview?.periods, pending.data?.monthlyNoticeReview?.periods);
    noticeUnavailable=false;
    rows.push(filing(3,period,amendment,2700000,true));
    const processed = await read("test-b");
    assert.equal(processed.data?.monthlyNoticeReview, undefined);
    assert.deepEqual(processed.data?.n30?.data.map(r=>r.period_total_amount), [2700000,3013921]);
    assert.equal(processed.data?.n30?.source.records?.[0].id,3);
    noticeUnavailable=true;
    const expiredAt = later + 7 * 3600000;
    Date.now = () => expiredAt;
    assert.equal((await read("test-b")).data?.n30, null);
    rows.pop(); // Cold worker, only the superseded filing is available.
    const partial = await read("test-c");
    assert.equal(partial.state,"partial");
    assert.equal(partial.data?.monthlyNoticeReview?.unavailable,true);
    assert.equal(partial.data?.n30,null);
  } finally { globalThis.fetch = savedFetch; Date.now = savedClock; }
});
import { reconcileDossierMonthly } from "./monthly-dossier-notices";

test("historical amendments still select the screen document after the feed ages out", () => {
  const prior = filing(5, "1404-08-30", original, 100);
  const revised = filing(6, "1404-08-30", amendment, 125, true);
  const result = reconcileDossierMonthly(symbol, [prior, revised], []);
  assert.deepEqual(result.rows.map(r => r.id), [6]);
  const unknown = reconcileDossierMonthly(symbol, [prior, {...revised, data:{...revised.data, unit:undefined}}], []);
  assert.deepEqual(unknown.rows, []);
  assert.deepEqual(unknown.review?.periods[0].sources, [original, amendment]);
});
