import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildMonthlySales, narrativeRate } from "../../lib/core/monthlyReport";
import type { CodalN30Data, N30ProductRow } from "../../lib/fundamental/types";
import { withKnownMonthlyQuantities, type QuantityWitnessedReport } from "../../lib/core/monthly-quantity";
import { foladQuantityFixture } from "../../relay/fixtures/codal-offline.mjs";

type Trace = { component: string; props: Record<string, unknown> };
const require = createRequire(import.meta.url);
function renderChart(reports: CodalN30Data[], capture = true) {
  const traces: Trace[] = [];
  const source = readFileSync(new URL("./MonthlySalesCharts.tsx", import.meta.url), "utf8");
  const javascript = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const components = ["Bar", "BarChart", "CartesianGrid", "Cell", "ComposedChart", "Legend", "Line", "LineChart", "ReferenceLine", "ResponsiveContainer", "Tooltip", "XAxis", "YAxis"];
  // Only the chart-library rendering is replaced. Actual component, core and formatting run unchanged.
  const recharts = Object.fromEntries(components.map(component => [component, (props: Record<string, unknown> & { children?: React.ReactNode }) => {
    traces.push({ component, props });
    return React.createElement("div", { "data-test-chart": component }, props.children);
  }]));
  const chartModule = { exports: {} as { default: React.ComponentType<{ reports: CodalN30Data[]; sourceTitle: string; sourceUrl: string | null }> } };
  const isolatedRequire = (id: string) => {
    if (id === "recharts" && capture) return recharts;
    return require(id.startsWith("@/") ? `../../${id.slice(2)}` : id);
  };
  vm.runInNewContext(javascript, { module: chartModule, exports: chartModule.exports, require: isolatedRequire, React }, { filename: "actual-MonthlySalesCharts.tsx" });
  const before = structuredClone(reports);
  const html = renderToStaticMarkup(React.createElement(chartModule.exports.default, {
    reports, sourceTitle: "گزارش همان شرکت", sourceUrl: "https://codal.ir/Reports/fixture",
  }));
  assert.deepEqual(reports, before, "Rendering must not mutate reports or backfill units");
  return { html, traces };
}
function product(overrides: Partial<N30ProductRow> = {}): N30ProductRow {
  return { product_name: "محصول آزمون", market: "داخلی", market_basis: "section_header", qty_unit: "تن",
    production_qty: 20, sales_qty: 10, sales_rate: 100, sales_amount: 1, ...overrides };
}
function report(date: string, products = [product()], overrides: Partial<CodalN30Data> = {}): CodalN30Data {
  return { symbol: "نمونه آزمون", report_kind: "ن-۳۰", period_end: date, fiscal_year: 1405,
    unit: "میلیون ریال", products, period_total_amount: products.reduce((sum, row) => sum + (row.sales_amount ?? 0), 0),
    fy_cumulative_amount: 100, ...overrides };
}
const chartData = (trace: Trace) => trace.props.data as Array<Record<string, string | number | null>>;
const values = (trace: Trace, key: string) => Array.from(chartData(trace), row => row[key]);
const formatter = (trace: Trace) => trace.props.formatter as (value: unknown, name: unknown) => [string, string];

test("monthly product ledger includes every row and preserves units independently", () => {
  const rows = [product({ product_name: "محصول اول", qty_unit: "تن" }),
    product({ product_name: "محصول دوم", qty_unit: null })];
  const { html } = renderChart([report("1405-08-30", rows)]);
  const ledger = html.slice(html.indexOf("فروش به تفکیک محصول"));
  assert.match(ledger, /محصول اول/);
  assert.match(ledger, /محصول دوم/);
  const second = ledger.split("محصول دوم")[1].split("</tr>")[0];
  assert.equal(second.match(/>—</g)?.length, 4);
});

test("sales summary compares exact calendar months and leaves missing or zero bases unavailable", () => {
  const { html } = renderChart([
    report("1405-08-30", [], { period_total_amount: 125 }),
    report("1405-07-30", [], { period_total_amount: 100 }),
    report("1405-03-31", [], { period_total_amount: 40 }),
    report("1404-08-30", [], { period_total_amount: 0 }),
  ]);
  assert.ok(html.includes("۲۵٪ رشد"));
  assert.equal(html.match(/قابل محاسبه نیست/g)?.length, 2);
  assert.ok(html.includes("۱۴۰۵-۰۲"));
});

test("issued premium uses the existing amount charts without mixing older sales or displaying product metrics", () => {
  const old = report("1405-06-31");
  const premium = report("1405-07-30", [], {
    monthly_measure: "issued_premium", period_total_amount: 15463740, fy_cumulative_amount: 86789498,
  });
  const { html, traces } = renderChart([old,premium]);
  assert.match(html, /حق بیمهٔ صادره ماهانه/);
  assert.doesNotMatch(html, /روند نرخ فروش|ترکیب فروش/);
  const bars = traces.find(trace => trace.component === "ComposedChart");
  assert.ok(bars);
  assert.equal(values(bars,"current")[5],null);
  assert.equal(values(bars,"current")[6],15463740);
});

test("service and leasing accounts keep their own monthly metrics in the existing chart", () => {
  for (const [measure,label,amount] of [
    ["service_recognized_income","درآمد شناسایی‌شدهٔ خدمات و فروش",19505116],
    ["leasing_reported_income","درآمدهای گزارش‌شدهٔ لیزینگ",326990],
  ] as const) {
    const old = report("1405-06-31");
    const current = report("1405-07-30", [], { monthly_measure: measure, period_total_amount: amount });
    const { html, traces } = renderChart([old,current]);
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /روند نرخ فروش|ترکیب فروش/);
    const bars = traces.find(trace => trace.component === "ComposedChart");
    assert.ok(bars);
    assert.deepEqual(values(bars,"current").slice(5,7),[null,amount]);
  }
});

test("monthly charts render declared units, actual values, calendar gaps and unit-bearing tooltips", () => {
  const reports = [report("1405-01-31"), report("1405-03-31", [product({ sales_rate: 200 })])];
  const { html, traces } = renderChart(reports);
  assert.ok(html.includes("واحد نرخ: ریال به ازای تن"));
  assert.ok(html.includes("واحد مقدار: تن"));
  assert.ok(html.includes("https://codal.ir/Reports/fixture"));
  const lines = traces.filter(trace => trace.component === "ComposedChart");
  assert.equal(lines.length, 2, "Monthly bars and one same-unit rate chart");
  assert.deepEqual(values(lines[1], "s0"), [100, null, 200]);
  assert.deepEqual(values(traces.find(trace => trace.component === "BarChart" && "production" in chartData(trace)[0])!, "production"), [20, null, 20]);
  assert.ok(traces.filter(trace => trace.component === "Line").every(trace => trace.props.connectNulls === false));
  const tooltips = traces.filter(trace => trace.component === "Tooltip");
  assert.deepEqual(Array.from(formatter(tooltips[2])(100, "نرخ")), ["۱۰۰ ریال به ازای تن", "نرخ"]);
  assert.deepEqual(Array.from(formatter(tooltips[3])(20, "تولید")), ["۲۰ تن", "تولید"]);
  assert.equal(formatter(tooltips[2])(null, "نرخ")[0], "—");
  assert.equal(buildMonthlySales(reports)!.rateSeries[0].points[1].rate, null);
});

test("different valid rate denominators get separate axes and an unknown series cannot erase valid peers", () => {
  const reports = [report("1405-01-31", [
    product({ product_name: "تن معتبر", sales_amount: 3, sales_rate: 100 }),
    product({ product_name: "عدد معتبر", qty_unit: "عدد", sales_amount: 2, sales_rate: 200 }),
    product({ product_name: "بازار نامعلوم", market_basis: undefined, sales_amount: 1, sales_rate: 300 }),
  ])];
  const { html, traces } = renderChart(reports);
  assert.ok(html.includes("ریال به ازای تن")); assert.ok(html.includes("ریال به ازای عدد"));
  assert.ok(html.includes("نرخ‌های با واحد نامعلوم رسم نشده‌اند"));
  const rateCharts = traces.filter(trace => trace.component === "ComposedChart").slice(1);
  assert.equal(rateCharts.length, 2);
  assert.deepEqual(Object.keys(chartData(rateCharts[0])[0]), ["label", "monthKey", "s0", "prior"]);
  assert.deepEqual(Object.keys(chartData(rateCharts[1])[0]), ["label", "monthKey", "s1", "prior"]);
  assert.equal(chartData(rateCharts[0])[0].s0, 100); assert.equal(chartData(rateCharts[1])[0].s1, 200);
  assert.equal(buildMonthlySales(reports)!.rateSeries[2].points[0].rate, 300, "Unknown numeric source value remains in core");
  const quantities = traces.filter(trace => trace.component === "BarChart" && "production" in chartData(trace)[0]);
  assert.equal(quantities.length, 1, "Other products cannot invalidate the selected main product's own valid unit");
  assert.deepEqual(values(quantities[0], "sales"), [10]);
});

test("mixed units within the main product keep valid market rates but cannot certify a quantity sum", () => {
  const reports = [report("1405-01-31", [
    product({ sales_amount: 2 }),
    product({ market: "صادراتی", qty_unit: "عدد", sales_amount: 1, sales_rate: 200 }),
  ])];
  const model = buildMonthlySales(reports)!;
  assert.equal(model.prodVsSales[0].sales, 20, "The existing numeric core sum is unchanged");
  assert.equal(model.prodVsSales[0].quantityUnit, null);
  const { html, traces } = renderChart(reports);
  assert.equal(traces.filter(trace => trace.component === "ComposedChart").length, 3);
  assert.equal(traces.filter(trace => trace.component === "BarChart" && "production" in chartData(trace)[0]).length, 0);
  assert.ok(html.includes("مقدار قابل‌مقایسهٔ تولید و فروش موجود نیست"));
  assert.ok(!html.includes("افزایش موجودی"));
  assert.ok(traces.filter(trace => trace.component === "Bar").some(trace => String(trace.props.name).includes("صادراتی")));
});

test("unit changes split the existing calendar into separate plots and suppress cross-unit rate narrative", () => {
  const reports = [report("1405-01-31"), report("1405-03-31", [product({ qty_unit: "عدد", sales_rate: 400 })])];
  const model = buildMonthlySales(reports)!;
  assert.equal(model.rateSeries[0].rateUnit, null);
  assert.ok(narrativeRate(model), "The old numeric narrative exists and must not certify mixed units in UI");
  const { html, traces } = renderChart(reports);
  const rates = traces.filter(trace => trace.component === "ComposedChart").slice(1);
  assert.equal(rates.length, 2);
  assert.deepEqual(values(rates[0], "s0"), [100, null, null]);
  assert.deepEqual(values(rates[1], "s0"), [null, null, 400]);
  const quantities = traces.filter(trace => trace.component === "BarChart" && "production" in chartData(trace)[0]);
  assert.equal(quantities.length, 2);
  assert.deepEqual(values(quantities[0], "sales"), [10, null, null]);
  assert.deepEqual(values(quantities[1], "sales"), [null, null, 10]);
  assert.ok(!html.includes("بالاتر از میانگین بازهٔ گزارش‌شده"));
  assert.ok(!html.includes("پایین‌تر از میانگین بازهٔ گزارش‌شده"));
});

test("unknown numerator leaves valid quantity visible but cannot label a rate as rial", () => {
  const { html, traces } = renderChart([report("1405-01-31", [product()], { unit: undefined })]);
  assert.ok(html.includes("نرخ فروش با واحد معتبر موجود نیست"));
  assert.ok(!html.includes("واحد نرخ: ریال"));
  assert.ok(html.includes("واحد مقدار: تن"));
  assert.equal(traces.filter(trace => trace.component === "LineChart").length, 0);
  assert.deepEqual(values(traces.find(trace => trace.component === "BarChart" && "production" in chartData(trace)[0])!, "sales"), [10]);
});

test("reported quantity zero stays zero, while missing quantities stay gaps", () => {
  const { html, traces } = renderChart([
    report("1405-01-31", [product({ production_qty: 0, sales_qty: 0 })]),
    report("1405-03-31", [product({ production_qty: null })]),
  ]);
  assert.ok(html.includes("واحد مقدار: تن"));
  const quantities = traces.find(trace => trace.component === "BarChart" && "production" in chartData(trace)[0])!;
  assert.deepEqual(values(quantities, "production"), [0, null, null]);
  assert.deepEqual(values(quantities, "sales"), [0, null, null]);
  const tooltips = traces.filter(trace => trace.component === "Tooltip");
  assert.equal(formatter(tooltips[tooltips.length - 1])(0, "فروش")[0], "۰ تن");
});

test("legacy, services, explicit null and out-of-catalog units remain honest unavailable states", () => {
  for (const row of [
    product({ market_basis: undefined }), product({ market: "خدمات" }),
    product({ qty_unit: null }), product({ qty_unit: "هزار تن" }),
  ]) {
    const reports = [report("1405-01-31", [row], { qty_unit: "تن" })];
    const { html, traces } = renderChart(reports);
    assert.ok(html.includes("نرخ فروش با واحد معتبر موجود نیست"));
    assert.ok(html.includes("مقدار قابل‌مقایسهٔ تولید و فروش موجود نیست"));
    assert.equal(traces.filter(trace => trace.component === "BarChart" && "production" in chartData(trace)[0]).length, 0);
    assert.equal(traces.filter(trace => trace.component === "LineChart").length, 0);
    assert.equal(buildMonthlySales(reports)!.rateSeries[0].points[0].rate, 100);
    assert.ok(!html.includes("افزایش موجودی"), "Unknown quantity units must not certify inventory narrative");
  }
});

test("real Recharts SSR retains unit labels, source and explicit unavailable state without chart mocks", () => {
  const ready = renderChart([report("1405-01-31")], false).html;
  assert.ok(ready.includes("واحد نرخ: ریال به ازای تن"));
  assert.ok(ready.includes("واحد مقدار: تن"));
  assert.ok(ready.includes('id="q-monthly-sales"')); assert.ok(ready.includes('id="q-cumulative"'));
  assert.ok(ready.includes('id="q-sales-mix"')); assert.ok(ready.includes('id="q-prod-vs-sales"'));
  assert.ok(ready.includes("گزارش همان شرکت"));
  const unknown = renderChart([report("1405-01-31", [product({ qty_unit: null })])], false).html;
  assert.ok(unknown.includes('role="status"')); assert.ok(unknown.includes("واحد نامعلوم"));
});

test("actual archived HTML through parser, quantity gate, core and UI renders goods markets separately while rates stay unknown", () => {
  const fixture = foladQuantityFixture();
  const reports = [withKnownMonthlyQuantities(fixture.report)];
  const { html, traces } = renderChart(reports);
  assert.ok(html.includes('محصولات گرم — کالای داخلی'));assert.ok(html.includes('محصولات گرم — کالای صادراتی'));
  assert.ok(html.includes('خدمات در این نمودار نیست'));assert.ok(html.includes('هر نمودار فقط کالای همان بازار است'));
  assert.ok(html.includes('واحد مقدار: هزار تن'));assert.ok(html.includes('نرخ فروش با واحد معتبر موجود نیست'));
  assert.ok(!html.includes('واحد نرخ: ریال'));assert.ok(!html.includes('افزایش موجودی'));
  const charts = traces.filter(t => t.component === 'BarChart' && "production" in chartData(t)[0]);
  assert.equal(charts.length, 2);
  assert.deepEqual(values(charts[0], 'production'), [279]);assert.deepEqual(values(charts[0], 'sales'), [238]);
  assert.deepEqual(values(charts[1], 'production'), [0]);assert.deepEqual(values(charts[1], 'sales'), [66]);
  assert.equal(traces.filter(t => t.component === 'LineChart').length, 0, 'No unverified rate lines');
  const tooltips = traces.filter(t => t.component === 'Tooltip');
  assert.equal(formatter(tooltips.at(-1)!)(0, 'تولید')[0], '۰ هزار تن');
  assert.equal(formatter(tooltips.at(-2)!)(279, 'تولید')[0], '۲۷۹ هزار تن');
  assert.equal(fixture.counts.network, 0);
  const real = renderChart(reports, false).html;
  assert.ok(real.includes('محصولات گرم — کالای داخلی'));assert.ok(real.includes('واحد مقدار: هزار تن'));
});

test("a failed scoped witness cannot turn into a goods-and-service aggregate or erase a healthy market", () => {
  const raw = foladQuantityFixture().report as QuantityWitnessedReport;
  const domestic = raw.products.find(p => p.product_name === 'محصولات گرم' && p.market === 'داخلی')!;
  domestic.quantity_witness!.htmlSha256 = '0'.repeat(64);
  const { html, traces } = renderChart([withKnownMonthlyQuantities(raw)]);
  assert.ok(html.includes('محصولات گرم — کالای داخلی: مقدار قابل‌مقایسهٔ تولید و فروش موجود نیست'));
  assert.ok(html.includes('محصولات گرم — کالای صادراتی'));
  const charts = traces.filter(t => t.component === 'BarChart' && "production" in chartData(t)[0]);
  assert.equal(charts.length, 1);assert.deepEqual(values(charts[0], 'production'), [0]);
  assert.deepEqual(values(charts[0], 'sales'), [66]);
  assert.ok(!html.includes('افزایش موجودی'));assert.ok(!html.includes('واحد نرخ: ریال'));
});

test("scoped UI preserves the existing calendar gaps and never borrows a witness from an older amendment", () => {
  const raw = foladQuantityFixture().report as QuantityWitnessedReport;
  const earlier = structuredClone(raw);earlier.period_end = '1405-04-31';earlier.quantity_source!.periodEnd = earlier.period_end;
  for (const p of earlier.products) p.quantity_witness!.periodEnd = earlier.period_end;
  const amendment = structuredClone(raw);
  delete amendment.products.find(p => p.product_name === 'محصولات گرم' && p.market === 'داخلی')!.quantity_witness;
  const { html, traces } = renderChart([amendment, raw, earlier].map(withKnownMonthlyQuantities));
  assert.ok(html.includes('ماه فاقد مقدار کامل یا واحد معتبر خالی می‌ماند'));
  const charts = traces.filter(t => t.component === 'BarChart' && "production" in chartData(t)[0]);
  assert.deepEqual(values(charts[0], 'production'), [279, null, null]);
  assert.deepEqual(values(charts[0], 'sales'), [238, null, null]);
  assert.deepEqual(values(charts[1], 'production'), [0, null, 0]);
  assert.deepEqual(values(charts[1], 'sales'), [66, null, 66]);
});

test("the rate comparison shows actual periods, like units and percentage across a calendar gap", () => {
  const {html} = renderChart([report("1405-08-30", [product({sales_rate:125})]), report("1405-06-31")]);
  const table=html.split("مقایسهٔ نرخ فروش · ریال به ازای تن")[1].split("</table>")[0];
  assert.match(table,/۱۴۰۵-۰۶/);
  assert.match(table,/۱۴۰۵-۰۸/);
  assert.match(table,/۲۵٪ رشد/);
});

test("time runs left to right and three same-unit products have distinct charts with a common scale", () => {
  const rows = ["الف", "ب", "ج"].map((product_name, i) =>
    product({ product_name, sales_amount: 3 - i, sales_rate: 100 * (i + 1) }));
  const reports = [report("1405-08-30", rows), report("1405-06-31", rows)];
  const { traces } = renderChart(reports);
  assert.ok(traces.filter(t => t.component === "XAxis").every(t => t.props.reversed !== true));
  const charts = traces.filter(t => t.component === "ComposedChart").slice(1);
  assert.equal(charts.length, 3);
  charts.forEach((chart, i) => {
    assert.deepEqual(values(chart, "monthKey").slice(-3), ["1405-06", "1405-07", "1405-08"]);
    assert.equal(values(chart, "s" + i).at(-2), null);
  });
  assert.equal(traces.filter(t => t.component === "YAxis" && Array.isArray(t.props.domain) && t.props.domain[1] === 300).length, 3);
  assert.equal(buildMonthlySales(reports, undefined, "ب")?.mainProductName, "ب");
});

test("paired bars match exact prior-year months and the two means use separate calendar windows", () => {
  const observations: [string, number][] = [
    ["1404-03-31", 800], ["1404-12-29", 500], ["1405-01-31", 100], ["1405-03-31", 300],
  ];
  const { traces, html } = renderChart(observations.map(([period, sales_rate]) => report(period, [product({sales_rate})])));
  const rateChart = traces.filter(t => t.component === "ComposedChart").at(-1)!;
  assert.deepEqual(values(rateChart, "s0"), [100, null, 300]);
  assert.deepEqual(values(rateChart, "prior"), [null, null, 800]);
  const benchmarks = traces.filter(t => t.component === "ReferenceLine").slice(-2);
  assert.deepEqual(benchmarks.map(t => t.props.y), [300, 200]);
  assert.match(html, /۳ از ۱۲ ماه/);
  assert.match(html, /۲ از ۳ ماه/);
});

test("cumulative bars take each filing's own fiscal total, keeping missing months and reported zeros distinct", () => {
  const rows: [string, number][] = [["1404-03-31",0],["1404-12-29",900],["1405-01-31",100],["1405-03-31",500]];
  const { traces, html } = renderChart(rows.map(([period, fy_cumulative_amount]) => report(period, [], {fy_cumulative_amount})));
  const chart = traces.find(t => t.component === "BarChart" && "current" in chartData(t)[0])!;
  assert.deepEqual(values(chart,"current"),[100,null,500]);
  assert.deepEqual(values(chart,"prior"),[null,null,0]);
  const benchmarks = traces.filter(t => t.component === "ReferenceLine" && t.props.ifOverflow === "extendDomain");
  assert.deepEqual(benchmarks.map(t => t.props.y),[500,300]);
  assert.match(html,/۳ از ۱۲ ماه/); assert.match(html,/۲ از ۳ ماه/);
  assert.doesNotMatch(html,/Infinity|NaN/);
});
