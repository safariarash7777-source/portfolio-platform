import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import ts from "typescript";
import type { MemberFinanceSummary } from "./PersonalFinance";

// Exercise the actual two role-specific presentation entry points. Only framework
// navigation/rendering boundaries are replaced. Route authorization is tested
// separately at the HTTP boundary; this test cannot prove RLS.
function load<P extends object>(path: string, seams: Record<string, unknown> = {}) {
  const filename=resolve(path), local=createRequire(filename), output={exports:{} as {default:React.ComponentType<P>}};
  const compiled=ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
  const link=({href,children,className}:{href:string,children:React.ReactNode,className?:string}) => <a href={href} className={className}>{children}</a>;
  new Function("require","module","exports",compiled)((name:string)=>name==="next/link"?link:name in seams?seams[name]:local(name.startsWith("@/")?resolve(name.slice(2)):name),output,output.exports);
  return output.exports.default;
}
const fauxError=({label}:{label:string}) => <p role="alert">{label}</p>;
const Member=load<{summary:MemberFinanceSummary}>("components/dashboard/PersonalFinance.tsx",{"@/components/dashboard/ReadError":fauxError});
const Desk=load<{observedAt:string,quality:string,controls:React.ReactNode}>("components/admin/DeskFrontPage.tsx",{"./DeskFrontPage.module.css":{}});
const fixture:MemberFinanceSummary={assetsState:"empty",version:null,recordedAt:null,assetCount:null,debtsState:"empty",debtCount:null,scopeState:"empty",targetState:"empty"};
test("member without records gets an asset action, not invented zeroes, returns, or any manager link",()=>{
  const body=renderToStaticMarkup(<Member summary={fixture}/>);
  assert.match(body,/اولین دارایی را ثبت کنید/);assert.match(body,/هنوز ثبت نشده/);
  assert.doesNotMatch(body,/href="\/admin|۰ تومان/);
  for(const dest of ["/dashboard/holdings#asset-editor","/dashboard/holdings#debt-editor","/dashboard/holdings#investment-scope","/dashboard/consultation","/dashboard/goals","/dashboard/cashflow","/dashboard/cashflow#period-budget"]) assert.ok(body.includes('href="'+dest+'"'),dest);
});
test("failed owner read does not turn into a new account or fabricated amount",()=>{
  const body=renderToStaticMarkup(<Member summary={{...fixture,assetsState:"error",debtsState:"error",scopeState:"error",targetState:"error"}}/>);
  assert.match(body,/خواندن ناموفق/);assert.match(body,/بازخوانی اطلاعات/);assert.doesNotMatch(body,/اولین دارایی را ثبت کنید|۰ تومان/);
});
test("desk prioritizes research and authorized case review; delayed source is not promoted to live",()=>{
  const body=renderToStaticMarkup(<Desk observedAt="زمان آزمایشی" quality="دریافت تازه در مهلت مقرر پاسخ نداد" controls={<button>بازخوانی داده</button>}/>);
  assert.match(body,/دریافت تازه در مهلت مقرر پاسخ نداد/);assert.match(body,/خواندن صفحه: زمان آزمایشی/);assert.equal((body.match(/<h1>/g)??[]).length,1);
  for(const route of ["/admin/research","/admin/consultation","/admin/overview","/symbol/فولاد#fundamental"]) assert.ok(body.includes('href="'+route+'"'));
  assert.doesNotMatch(body,/پروندهٔ مالی من|href="\/dashboard|در صف تأیید:|تومان/);
});

test("an unpriced asset opens its own editor and a missing value leaves a gap next to the verified point", () => {
  const summary: MemberFinanceSummary = {
    ...fixture, assetsState: "ready", assetCount: 1, version: 2,
    picture: {
      assets: null, debts: null, net: null, estimated: false, stale: false, pricesFailed: false,
      due: null, incompleteSchedule: false,
      positions: [{ id: "sample-asset", name: "سهام نمونه", amount: null, source: null, asOf: null, weight: null, estimated: false }],
      history: { state: "ready", points: [
        { id: "first", version: 1, date: "2026-11-29T10:00:00Z", amount: 1000000, estimated: true },
        { id: "second", version: 2, date: "2026-12-01T10:00:00Z", amount: null, estimated: false },
      ] },
    },
  };
  const page = renderToStaticMarkup(<Member summary={summary} />);
  assert.match(page, /href="\/dashboard\/holdings#position-sample-asset"/);
  const plot = page.match(/<svg[^>]*class="dos-plot"[^>]*>([\s\S]*?)<\/svg>/)?.[1];
  assert.ok(plot);
  assert.equal((plot.match(/<circle /g) ?? []).length, 1);
  assert.doesNotMatch(plot, /<polyline /);
});

test("the first dated asset draws one point without implying a trend or inventing a missing value", () => {
  for (const amount of [1000000, 0, null]) {
    const summary: MemberFinanceSummary = {
      ...fixture, assetsState: "ready", assetCount: 1, version: 1,
      picture: {
        assets: amount, debts: null, net: null, estimated: false, stale: false, pricesFailed: false,
        due: null, incompleteSchedule: false, positions: [],
        history: { state: "ready", points: [
          { id: "first", version: 1, date: "2026-12-01T10:00:00Z", amount, estimated: false },
        ] },
      },
    };
    const page = renderToStaticMarkup(<Member summary={summary} />);
    const plot = page.match(/<svg[^>]*class="dos-plot"[^>]*>([\s\S]*?)<\/svg>/)?.[1];
    if (amount === null) assert.equal(plot, undefined);
    else {
      assert.ok(plot);
      assert.match(plot, /<circle cx="150"/);
      assert.doesNotMatch(plot, /NaN|Infinity|<polyline /);
      assert.match(page, /یک نسخهٔ قیمت‌دار ثبت شده است/);
    }
  }
});

test("isolated finance links return to pilot care and omit blocked destinations",()=>{
 const previous=process.env.NEXT_PUBLIC_PILOT_562;
 try {
  process.env.NEXT_PUBLIC_PILOT_562="isolated";
  const body=renderToStaticMarkup(<Member summary={fixture}/>);
  assert.match(body,/href="#care"/);
  assert.doesNotMatch(body,/href="\/dashboard\/(goals|consultation)"/);
 } finally {
  if(previous===undefined)delete process.env.NEXT_PUBLIC_PILOT_562;
  else process.env.NEXT_PUBLIC_PILOT_562=previous;
 }
});
