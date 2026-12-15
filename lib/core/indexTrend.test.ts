// تست‌های سری روند شاخص (M5) — فقط تابع pure؛ بدون شبکه.
// اجرا: npx tsx --test lib/core/indexTrend.test.ts
import test from "node:test";
import assert from "node:assert";
import { buildIndexSeries, type IndexHistRow } from "./indexTrend";

const row = (jdate: string, total: number, ew: number | null = null): IndexHistRow => ({
  jdate,
  total_index: total,
  equal_weight_index: ew,
  trade_value: null,
});

test("مرتب‌سازی صعودی بر اساس jdate (ورودی نزولی است)", () => {
  const s = buildIndexSeries([row("1405/04/27", 2100000), row("1405/04/25", 2050000), row("1405/04/26", 2080000)]);
  const total = s.find((x) => x.id === "total")!;
  assert.deepEqual(
    total.points.map((p) => p.jdate),
    ["1405/04/25", "1405/04/26", "1405/04/27"],
  );
});

test("سری هم‌وزن فقط از ردیف‌های دارای مقدار مثبت ساخته می‌شود", () => {
  const s = buildIndexSeries([row("1405/04/25", 2050000, 800000), row("1405/04/26", 2080000, null)]);
  const ew = s.find((x) => x.id === "equal_weight")!;
  assert.equal(ew.points.length, 1);
  assert.equal(ew.points[0].value, 800000);
});

test("ردیف نامعتبر (شاخص صفر/منفی) حذف می‌شود", () => {
  const s = buildIndexSeries([row("1405/04/25", 0), row("1405/04/26", -5), row("1405/04/27", 2100000)]);
  const total = s.find((x) => x.id === "total")!;
  assert.equal(total.points.length, 1);
});

test("jdate تکراری فقط یک بار می‌آید", () => {
  const s = buildIndexSeries([row("1405/04/25", 2050000), row("1405/04/25", 9999999)]);
  const total = s.find((x) => x.id === "total")!;
  assert.equal(total.points.length, 1);
  assert.equal(total.points[0].value, 2050000);
});

test("ورودی خالی → خروجی خالی (بدون عدد ساختگی)", () => {
  assert.deepEqual(buildIndexSeries([]), []);
});

// Exercise the actual selector and click handlers, keeping the browser-only canvas
// outside the Node test. Each instance has its own local state, as in the dialog.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { isValidElement } from "react";
import ts from "typescript";
import type { IndexSeries } from "./indexTrend";
import { chartWindow } from "../desk/workspace-model";

type Id = IndexSeries["id"];
type Button = { children: string; "aria-pressed": boolean; onClick: () => void };
type Selection = { id: Id; onSelect: (id: Id) => void };

function selector() {
  const local = createRequire(import.meta.url);
  const filename = new URL("../../components/market/IndexTrendChart.tsx", import.meta.url);
  const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const output = { default: undefined as unknown as (p: {series: IndexSeries[]; selection?: Selection}) => unknown };
  let state: unknown;
  runInNewContext(compiled, { exports: output, require(name: string) {
    if (name === "react/jsx-runtime") return local(name);
    if (name === "react") return {
      useState(value: unknown) { return [state ?? value, (next: unknown) => { state = next; }]; },
      useRef: () => ({current: null}), useEffect: () => undefined,
    };
    if (name === "@/lib/useChartTheme") return {useThemeToken: () => "light"};
    if (name === "@/lib/format" || name === "lightweight-charts") return {};
    throw Error(name);
  }});
  function buttons(node: unknown): Button[] {
    if (Array.isArray(node)) return node.flatMap(buttons);
    if (!isValidElement<Button>(node)) return [];
    return node.type === "button" ? [node.props] : buttons(node.props.children);
  }
  return (series: IndexSeries[], selection?: Selection) => buttons(output.default({series, selection}));
}

const selected = (list: Button[]) => list.filter(b => b["aria-pressed"]).map(b => b.children);

test("desk and detail instances follow one selected series through each window", () => {
  const series = buildIndexSeries(Array.from({length: 180}, (_, i) =>
    row("1405/" + String(1 + Math.floor(i/30)).padStart(2, "0") + "/" + String(1 + i%30).padStart(2,"0"), 500+i, 200+i)));
  const panel = selector(), detail = selector();
  let active: Id = "total";
  const selection = () => ({ id: active, onSelect: (id: Id) => {active = id;} });
  for (const n of [30, 90, 180]) {
    const rows = chartWindow(series, n);
    assert.deepEqual(rows.map(s => s.points.length), [n,n]);
    assert.deepEqual(rows.map(s => s.points[0].value), [680-n,380-n]);
    panel(rows, selection())[1].onClick();
    assert.deepEqual(selected(detail(rows, selection())), [rows[1].faName]);
    detail([...rows].reverse(), selection())[1].onClick();
    assert.deepEqual(selected(panel(rows, selection())), [rows[0].faName]);
  }
});

test("standalone chart keeps its own selection by id and tolerates a missing series", () => {
  const a = selector(), b = selector();
  const series = buildIndexSeries([row("1405/01/01", 100, 40)]);
  a(series)[1].onClick();
  assert.deepEqual(selected(a([...series].reverse())), [series[1].faName]);
  assert.deepEqual(selected(b(series)), [series[0].faName]);
  assert.deepEqual(selected(a([series[0]])), [series[0].faName]);
  assert.deepEqual(selected(b([series[1]])), [series[1].faName]);
  assert.deepEqual(a([]), []);
});
