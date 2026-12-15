import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as format from "../../lib/format";

function renderMemberDashboard(pilot = false) {
  const testProcess = { env: pilot ? { NEXT_PUBLIC_PILOT_562: "isolated" } : {} };
  const loaded = { exports: {} as { default: (props: unknown) => React.ReactElement } };
  const jsx = (type: React.ElementType, props: object) => React.createElement(type, props);
  runInNewContext(ts.transpileModule(readFileSync(new URL("../../app/(protected)/dashboard/DashboardClient.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, { exports: loaded.exports, process: testProcess, require: function dependency(name: string): unknown {
    if (name === "react") return { useState: (initial: unknown) => [initial, () => {}], useCallback: (fn: unknown) => fn, useRef: (value: unknown) => ({ current: value }) };
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: React.Fragment };
    if (name === "next/link") return { __esModule: true, default: ({ prefetch: _unused, ...props }: React.ComponentProps<"a"> & { prefetch?: boolean }) => React.createElement("a", props) };
    if (name === "next/navigation") return { useRouter: () => ({}) };
    if (name === "lucide-react") return new Proxy({}, { get: () => () => null });
    if (name === "@/lib/format") return format;
    if (name === "@/components/dashboard/PersonalFinance") {
      const finance = { exports: {} };
      const code = ts.transpileModule(readFileSync(new URL("./PersonalFinance.tsx", import.meta.url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      }).outputText;
      runInNewContext(code, { exports: finance.exports, process: testProcess, require: dependency });
      return finance.exports;
    }
    if (name === "@/components/quiz/quizData") return { RISK_PROFILES: {} };
    return { __esModule: true, default: () => null };
  } });
  return renderToStaticMarkup(loaded.exports.default({ userId: "synthetic-member", userName: "عضو مصنوعی", userEmail: "", userRole: "user", assessment: null, portfolio: null, holdings: [], snapshots: [], transactions: [], telegramLinked: false, payment: null, scoreHistory: [], revalidationExpiredAt: null, announcements: [], portfolioVersions: [] }));
}

test("ordinary-member dashboard exposes the real independent cash-flow route without fabricated activity", () => {
  const html = renderMemberDashboard();
  assert.match(html, /href="\/dashboard\/cashflow"[^>]*>بازکردن دفتر جریان نقد/);
  assert.match(html, /href="\/dashboard\/cashflow#period-budget"[^>]*>بررسی بودجه و هزینه‌ها/);
  assert.match(html, /href="\/dashboard\/goals"[^>]*>ثبت و پیگیری هدف مالی/);
  assert.match(html, /آرش صفری · فضای مالی شخصی/);
  assert.match(html, /نبود ثبت، درآمد یا هزینهٔ صفر را تأیید نمی‌کند/);
  assert.match(html, /دارایی و قسط خودکار به این دفتر منتقل نمی‌شوند/);
  assert.doesNotMatch(html, /آرش سفری|آرش سفاری|href="\/admin/);
  for (const [label, anchor] of [["مشاهده و ثبت دارایی", "asset-editor"], ["مشاهده و ثبت بدهی", "debt-editor"], ["بررسی محدودهٔ سبد", "investment-scope"]]) {
    assert.match(html, new RegExp(`href="/dashboard/holdings#${anchor}"[^>]*>${label}`));
    const destination = readFileSync(new URL("../../app/(protected)/dashboard/holdings/page.tsx", import.meta.url), "utf8");
    assert.match(destination, new RegExp(`id="${anchor}"`));
  }
});

test("isolated pilot keeps cash flow and budget, and routes consultation to the embedded service", () => {
  const html = renderMemberDashboard(true);
  assert.match(html, /href="\/dashboard\/cashflow"/);
  assert.match(html, /href="\/dashboard\/cashflow#period-budget"/);
  assert.match(html, /href="#care"/);
  assert.doesNotMatch(html, /href="\/(?:admin|dashboard\/(?:goals|consultation))/);
});
