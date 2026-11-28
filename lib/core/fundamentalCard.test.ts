// تست‌های کارت بنیادی نمادمحور (WP-F) — SPEC-symbol-fundamental-card.md
// پوشش: واحدها، ماه جلالی، YoY (حلقهٔ غایب = null)، سهم صادرات، شکاف تولید−فروش،
// روایت template لایهٔ ۱ (بند غایب حذف — نه عدد ساختگی) و تضمین واژگان ممنوع.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mrialToBToman,
  jalaliMonthLabel,
  priorYearMonth,
  buildNarrative,
  buildFundamentalCard,
} from "./fundamentalCard";
import type { CodalN30Data, N30ProductRow } from "@/lib/fundamental/types";

function prod(over: Partial<N30ProductRow> = {}): N30ProductRow {
  return {
    product_name: "کاتد",
    market: "داخلی",
    production_qty: 100,
    sales_qty: 90,
    sales_rate: 5_000_000,
    sales_amount: 450_000, // میلیون ریال
    ...over,
  };
}

function report(month: string, total: number, products: N30ProductRow[]): CodalN30Data {
  return {
    symbol: "فملی",
    report_kind: "ن-۳۰",
    period_end: `${month}-30`,
    fiscal_year: parseInt(month.slice(0, 4), 10),
    products,
    period_total_amount: total,
    fy_cumulative_amount: total,
    unit: 'میلیون ریال',
    qty_unit: 'تن',
  };
}

test("market basis: a historical domestic label is unknown without losing money or quantities", () => {
  const input = report("1405-01", 450_000, [prod({ market_basis: undefined })]);
  const before = JSON.stringify(input), card = buildFundamentalCard("تست", [input]);
  assert.equal(card.exportSharePct, null);
  assert.equal(card.latestProducts[0].market, "نامشخص");
  assert.equal(card.latestSalesBToman, 45); assert.equal(card.months12[0].totalAmount, 450_000);
  assert.equal(card.months12[0].domesticAmount, null); assert.equal(card.months12[0].exportAmount, null);
  assert.equal(card.prodSalesGap, 10); assert.equal(card.topProductRate, 5_000_000);
  assert.equal(JSON.stringify(input), before);
});

test("market basis: verified services are not domestic and only complete coverage permits zero", () => {
  const rows = [prod({ market_basis: "section_header", sales_amount: 60 }), prod({ product_name: "خدمت", market: "خدمات", market_basis: "section_header", sales_amount: 40 })];
  const r = report("1405-01", 100, rows), card = buildFundamentalCard("تست", [r]);
  assert.equal(card.months12[0].domesticAmount, 60); assert.equal(card.exportSharePct, 0);
  assert.equal(card.latestProducts[1].market, "خدمات"); assert.equal(card.marketUnavailableReason, null);
  assert.equal(buildFundamentalCard("تست", [{ ...r, period_total_amount: 101 }]).marketUnavailableReason, "incomplete-market-coverage");
  const signed = buildFundamentalCard("تست", [{ ...r, period_total_amount: 50, products: [rows[0], { ...rows[1], market: "صادراتی", sales_amount: -10 }] }]);
  assert.equal(signed.exportSharePct, null); assert.equal(signed.latestProducts[1].salesAmount, -10);
  assert.equal(signed.marketUnavailableReason, "signed-market-adjustment"); assert.equal(signed.months12[0].exportAmount, -10);
  for (const basis of [undefined, "unknown"] as const) {
    const unknown = buildFundamentalCard("تست", [{ ...r, products: [rows[0], { ...rows[1], market_basis: basis }] }]);
    assert.equal(unknown.exportSharePct, null); assert.equal(unknown.latestProducts[1].market, "نامشخص");
    assert.equal(unknown.latestSalesBToman, card.latestSalesBToman);
  }
});

test("mrialToBToman: میلیون ریال → میلیارد تومان (÷۱۰هزار)؛ نامعتبر → null", () => {
  assert.equal(mrialToBToman(450_000), 45);
  assert.equal(mrialToBToman(0), 0);
  assert.equal(mrialToBToman(null), null);
  assert.equal(mrialToBToman(NaN), null);
});

test("jalaliMonthLabel: 1404-04 → تیر 1404؛ نامعتبر → null", () => {
  assert.equal(jalaliMonthLabel("1404-04"), "تیر 1404");
  assert.equal(jalaliMonthLabel("1404-12"), "اسفند 1404");
  assert.equal(jalaliMonthLabel("1404-13"), null);
  assert.equal(jalaliMonthLabel(null), null);
});

test("priorYearMonth: 1404-04 → 1403-04", () => {
  assert.equal(priorYearMonth("1404-04"), "1403-04");
  assert.equal(priorYearMonth("bad"), null);
});

test("YoY: حلقهٔ سال قبل موجود → درصد؛ غایب → null صادق", () => {
  const card = buildFundamentalCard("فملی", [
    report("1403-04", 300_000, [prod()]),
    report("1404-04", 450_000, [prod()]),
  ]);
  assert.equal(card.latestMonth, "1404-04");
  assert.equal(card.yoyPct, 50);

  const noLoop = buildFundamentalCard("فملی", [report("1404-04", 450_000, [prod()])]);
  assert.equal(noLoop.yoyPct, null);
});

test("سهم صادرات و محصول اصلی از آخرین ماه", () => {
  const card = buildFundamentalCard("فملی", [
    report("1404-04", 1_000_000, [
      prod({ product_name: "کاتد", market: "داخلی", market_basis: "section_header", sales_amount: 600_000 }),
      prod({ product_name: "مفتول", market: "صادراتی", market_basis: "section_header", sales_amount: 400_000 }),
    ]),
  ]);
  assert.equal(card.topProductName, "کاتد");
  assert.equal(card.exportSharePct, 40);
});

test("شکاف تولید−فروش: جمع production−sales؛ بدون مقدار → null", () => {
  const card = buildFundamentalCard("فملی", [
    report("1404-04", 500_000, [
      prod({ production_qty: 120, sales_qty: 90 }),
      prod({ product_name: "مفتول", production_qty: 50, sales_qty: 60 }),
    ]),
  ]);
  assert.equal(card.prodSalesGap, 20); // (120-90)+(50-60)

  const noQty = buildFundamentalCard("فملی", [
    report("1404-04", 500_000, [prod({ production_qty: null, sales_qty: null })]),
  ]);
  assert.equal(noQty.prodSalesGap, null);
});

test("روایت لایهٔ ۱: کامل با YoY/محصول/صادرات؛ بدون فروش → null (بند حذف نه عدد ساختگی)", () => {
  const full = buildNarrative({
    monthLabel: "تیر 1404",
    salesBToman: 45.27,
    yoyPct: 12.5,
    topProductName: "کاتد",
    exportSharePct: 40,
  });
  assert.equal(
    full,
    "فروش تیر 1404: 45.3 میلیارد تومان — 12.5 درصد بیشتر از همین ماه پارسال. عمدتاً از کاتد و 40 درصد صادراتی."
  );
  const negative = buildNarrative({
    monthLabel: "تیر 1404",
    salesBToman: 45,
    yoyPct: -8,
    topProductName: null,
    exportSharePct: null,
  });
  assert.equal(negative, "فروش تیر 1404: 45 میلیارد تومان — 8 درصد کمتر از همین ماه پارسال.");
  assert.equal(buildNarrative({ monthLabel: "تیر 1404", salesBToman: null, yoyPct: null, topProductName: null, exportSharePct: null }), null);
});

test("سری ۱۲ ماه: یکتاسازی ماه، مرتب قدیم←جدید، حداکثر ۱۲", () => {
  const reports: CodalN30Data[] = [];
  for (let i = 1; i <= 14; i++) {
    const y = i <= 12 ? 1403 : 1404;
    const m = ((i - 1) % 12) + 1;
    reports.push(report(`${y}-${String(m).padStart(2, "0")}`, 100_000 * i, [prod()]));
  }
  const card = buildFundamentalCard("فملی", reports);
  assert.equal(card.months12.length, 12);
  assert.equal(card.months12[11].month, "1404-02");
  // monthlyYoY: ماه‌های 1404 حلقه دارند
  const y1404 = card.monthlyYoY.find((x) => x.month === "1404-01");
  assert.ok(y1404 && y1404.yoyPct !== null);
});

test("missing months keep the trailing calendar window and prior-year comparison separate", () => {
  const card = buildFundamentalCard("فملی", [
    report("1405-08", 200, []), report("1405-06", 140, []), report("1404-08", 100, []),
  ]);
  assert.deepEqual(card.months12.map(m => m.month), ["1405-06", "1405-08"]);
  assert.equal(card.yoyPct, 100);
});

test("ورودی خالی → کارت null-safe (بدون throw، بدون عدد ساختگی)", () => {
  const card = buildFundamentalCard("فملی", []);
  assert.equal(card.latestMonth, null);
  assert.equal(card.narrative, null);
  assert.equal(card.months12.length, 0);
});

test('unknown or mixed quantity units suppress quantity aggregates/rates, preserving monthly money', () => {
  const original = report('1405-06', 450_000, [prod()]);
  for (const input of [
    { ...original, qty_unit: null },
    { ...original, qty_unit: 'واحد' },
    { ...original, products: [prod({qty_unit:'تن'}),prod({qty_unit:'کیلوگرم'})] },
    { ...original, products: [prod({qty_unit:null})] },
  ]) {
    const card = buildFundamentalCard('فملی',[input]);
    assert.equal(card.prodSalesGap,null);assert.equal(card.topProductRate,null);
    assert.equal(card.quantityUnit,null);assert.equal(card.latestSalesBToman,45);
    assert.equal(card.latestProducts[0].salesQty,null);assert.equal(card.latestProducts[0].salesRate,null);
  }
  assert.equal(original.products[0].sales_qty,90,'input source rows remain unchanged');
});

test('declared common quantity and money units retain rates/gap with a denominator label', () => {
  const known=report('1405-06',450_000,[prod()]);
  const card=buildFundamentalCard('فملی',[known]);
  assert.equal(card.quantityUnit,'تن');assert.equal(card.prodSalesGap,10);assert.equal(card.topProductRate,5_000_000);
  assert.equal(buildFundamentalCard('فملی',[{...known,unit:null}]).topProductRate,null,'unverified numerator money unit suppresses rate');
});

test("واژگان ممنوع در خروجی روایت نیست (قانون Blueprint)", () => {
  const card = buildFundamentalCard("فملی", [
    report("1403-04", 300_000, [prod()]),
    report("1404-04", 450_000, [prod({ market: "صادراتی" })]),
  ]);
  const text = JSON.stringify(card);
  for (const banned of ["سیگنال", "توصیه", "بخرید", "بفروشید", "حد ضرر", "تارگت"]) {
    assert.ok(!text.includes(banned), `واژهٔ ممنوع در خروجی: ${banned}`);
  }
});
