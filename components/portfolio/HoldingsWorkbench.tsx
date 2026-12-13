"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useFinancialEditor } from "./FinancialEditors";
import { paymentReferenceDay } from "@/lib/portfolio/paymentSchedule";
import { Plus, Trash2, Save, AlertCircle, CheckCircle2, History, Info } from "lucide-react";
import { toPersianDigits, toLatinDigits, formatToman, formatJalali } from "@/lib/format";
import type { AssetClassRow, CoverageGap, HoldingPosition } from "@/lib/portfolio/contracts";
import { normalisePosition } from "@/lib/portfolio/financialInput";
import { positionFromStored } from "@/lib/portfolio/balanceSheet";
import { valuePositions } from "@/lib/portfolio/valuation";
import type { SymbolHistoryRow } from "@/lib/portfolio/prices";
import HoldingsImportPreview from "./HoldingsImportPreview";
import { financialSaveAttempt, sendFinancialAttempt, type FinancialSaveAttempt } from "@/lib/portfolio/saveAttempt";

/**
 * یک ردیفِ فرم.
 *
 * ⚠️ `positionKey` جدا از `label` نگه داشته می‌شود و `costBasis` هم حمل
 * می‌شود. نسخهٔ قبل فقط `positionKey` را نگه می‌داشت و هنگامِ ارسال همان را
 * جای `symbol`/`manual_label` می‌نوشت؛ یعنی قلمی که کلیدش با برچسبش فرق
 * داشت، یا بهای تمام‌شده داشت، با یک اصلاحِ سادهٔ مقدار آن اطلاعات را از
 * دست می‌داد. اصلاحِ یک عدد نباید بقیهٔ قلم را پاک کند.
 */
interface Row {
  /** کلیدِ پایدارِ قلم — با تغییرِ برچسب هم عوض نمی‌شود. */
  positionKey: string;
  /** نماد یا برچسبِ دستی، هرکدام که هست. */
  label: string;
  kind: "symbol" | "manual";
  assetClass: string;
  qty: string;
  unit: string;
  /** بهای تمام‌شده — رشتهٔ خالی یعنی ثبت‌نشده، نه صفر. */
  costBasis: string;
  asOf: string;
  title: string;
  ownershipPct: string;
  valuationMode: "market" | "declared" | "unpriced";
  declaredValue: string;
  currency: "IRT" | "IRR";
  valuationSource: string;
  valuationAsOf: string;
  valuationStatus: "valid" | "estimated";
}

export interface HistoryItem {
  id: string;
  version: number;
  note: string | null;
  createdAt: string;
}

const ASSET_CLASSES = ["gold", "fixed_income", "equity_ir", "fx", "cash"] as const;
/**
 * برچسبِ فارسیِ دستهٔ دارایی.
 *
 * ⚠️ `asset_class` در دیتابیس متنِ آزاد است (`CHECK (btrim(...) <> '')`)، پس
 * دسته‌ای خارج از این فهرست هم می‌تواند ذخیره شده باشد. چاپِ خامِ آن اسلاگ
 * کنارِ برچسب‌های فارسی، آن را مثلِ یک دستهٔ عادی نشان می‌داد — در حالی که
 * هیچ‌جای محاسبه آن را نمی‌شناسد. `assetLabel` صریح علامتش می‌زند؛ برچسبِ
 * تازه هم برایش اختراع نمی‌شود، چون حدس‌زدنِ دسته ممنوع است.
 */
const ASSET_LABEL: Record<string, string> = {
  gold: "طلا",
  fixed_income: "درآمد ثابت",
  equity_ir: "سهام ایران",
  fx: "ارز",
  cash: "نقد",
};

function assetLabel(assetClass: string): string {
  return ASSET_LABEL[assetClass] ?? `«${assetClass}» (دستهٔ ناشناخته)`;
}

const blank = (): Row => {
  const day = paymentReferenceDay(new Date()) ?? "";
  return {
  positionKey: "",
  label: "",
  kind: "symbol",
  assetClass: "gold",
  qty: "",
  unit: "عدد",
  costBasis: "",
  asOf: day,
  title: "", ownershipPct: "100", valuationMode: "market", declaredValue: "", currency: "IRT", valuationSource: "", valuationAsOf: day, valuationStatus: "estimated",
  };
};

export default function HoldingsWorkbench({
  ready,
  targetFailed,
  latestVersion,
  history,
  activeVersion,
  activePositions,
  rows: comparison,
  gaps,
  definitive,
  notes,
  totalValue,
  showComparison = true,
  showImport = true,
  priceRows = [],
}: {
  ready: boolean;
  targetFailed: boolean;
  latestVersion: number;
  history: readonly HistoryItem[];
  activeVersion: number | null;
  /** ریزِ اقلامِ نسخهٔ انتخابی — مستقل از قیمت و هدف نمایش داده می‌شود. */
  activePositions: readonly HoldingPosition[];
  rows: readonly AssetClassRow[];
  gaps: readonly CoverageGap[];
  definitive: boolean;
  notes: readonly string[];
  totalValue: number | null;
  showComparison?: boolean;
  showImport?: boolean;
  priceRows?: readonly SymbolHistoryRow[];
}) {

  const historical = activeVersion !== null && activeVersion !== latestVersion;
  const router = useRouter();
  const editor = useFinancialEditor("holdings");
  const fromPositions = (ps: readonly HoldingPosition[]): Row[] =>
    ps.length === 0
      ? historical ? [] : [blank()]
      : ps.map((p) => ({
          positionKey: p.positionKey,
          label: p.symbol ?? p.manualLabel ?? p.positionKey,
          kind: p.symbol ? ("symbol" as const) : ("manual" as const),
          assetClass: p.assetClass,
          qty: p.qty === null ? "" : String(p.qty),
          unit: p.unit,
          costBasis: p.costBasis === null ? "" : String(p.costBasis),
          asOf: p.asOf,
          title: p.title ?? "", ownershipPct: String(p.ownershipPct ?? 100), valuationMode: p.valuationMode ?? "market",
          declaredValue: p.declaredValue === null || p.declaredValue === undefined ? "" : String(p.declaredValue), currency: "IRT",
          valuationSource: p.valuationSource ?? "", valuationAsOf: p.valuationAsOf ?? p.asOf, valuationStatus: p.valuationStatus === "valid" ? "valid" : "estimated",
        }));

  // ⚠️ فرم از ریزِ همان نسخه‌ای پر می‌شود که باز شده. نسخهٔ قبلی فرم همیشه
  // خالی بود، پس «اصلاح» یعنی تایپِ دوبارهٔ همه‌چیز از صفر — و ریزِ اقلامِ
  // ذخیره‌شده اصلاً هیچ‌جا دیده نمی‌شد.
  const [rows, setRows] = useState<Row[]>(() => fromPositions(activePositions));
  const completed = useRef(false);
  const initialRows = useRef(JSON.stringify(rows));
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [seededFrom, setSeededFrom] = useState<number | null>(activeVersion);

  // با تعویضِ نسخه (کلیک روی تاریخچه) فرم دوباره از همان نسخه پر می‌شود.
  if (ready && seededFrom !== activeVersion) {
    setSeededFrom(activeVersion);
    setRows(fromPositions(activePositions));
  }

  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const pending = useRef<FinancialSaveAttempt | null>(null);
  const unresolved = useRef(false);
  const [uncertain, setUncertain] = useState(false), [conflict, setConflict] = useState(false);
  const editingLocked = historical || saving || uncertain || receiptUrl !== null || editor.locked;
  const needsWarning = receiptUrl === null && (JSON.stringify(rows) !== initialRows.current || saving || uncertain);
  useEffect(() => {
    if (!needsWarning) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [needsWarning]);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  // توکن در همان نشستِ فرم ثابت می‌ماند: دوبار کلیک یا retry نسخهٔ تکراری
  // نمی‌سازد. پس از ثبتِ موفق، توکنِ تازه برای ثبتِ بعدی ساخته می‌شود.
  const [token, setToken] = useState(() => crypto.randomUUID());

  const editRows = (update: React.SetStateAction<Row[]>) => {
    if (historical || saveLock.current || unresolved.current || completed.current || !editor.acquire()) return;
    setRows(update);
  };
  const patch = (i: number, p: Partial<Row>) =>
    editRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const cancel = () => {
    if (saveLock.current || unresolved.current || completed.current) return;
    setRows(JSON.parse(initialRows.current)); setError(""); setSaved(null); setConflict(false);
    pending.current = null; setToken(crypto.randomUUID()); editor.release();
  };

  const draftInput = (r: Row) => ({ position_key: r.positionKey.trim() || r.label.trim(), symbol: r.kind === "symbol" ? r.label.trim() : null,
    manual_label: r.kind === "manual" ? r.label.trim() : null, asset_class: r.assetClass, qty: r.qty.trim() === "" ? null : toLatinDigits(r.qty),
    unit: r.unit.trim(), cost_basis: r.costBasis.trim() || null, as_of: r.asOf, title: r.title, ownership_pct: r.ownershipPct,
    valuation_mode: r.valuationMode, declared_value: r.declaredValue, currency: r.currency, valuation_source: r.valuationSource,
    valuation_as_of: r.valuationAsOf, valuation_status: r.valuationStatus });
  const enteredRows = rows.filter(r => r.label || r.qty || r.costBasis || r.title || r.declaredValue);
  const validPositions = enteredRows.flatMap(row => {
    try {
      return [positionFromStored(normalisePosition(draftInput(row)))];
    } catch {
      return [];
    }
  });
  // Applying an import must preserve unfinished entries in the form.
  const importCurrent = validPositions.length === enteredRows.length ? validPositions : null;
  const seenKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  for (const { positionKey } of validPositions) {
    if (seenKeys.has(positionKey)) duplicateKeys.add(positionKey);
    seenKeys.add(positionKey);
  }
  const previewPositions = validPositions.filter(({ positionKey }) => !duplicateKeys.has(positionKey));
  const incompleteCount = rows.length - validPositions.length;
  const duplicateCount = validPositions.length - previewPositions.length;
  const draft = !historical && editor.active && enteredRows.length > 0
    ? valuePositions(previewPositions, priceRows, new Date())
    : null;
  const submit = async () => {
    if (saveLock.current || completed.current || conflict || activeVersion !== null && activeVersion !== latestVersion || !editor.acquire()) return;
    setError("");
    setSaved(null);
    // ⚠️ رفت‌وبرگشتِ بی‌اتلاف: کلید، برچسب و بهای تمام‌شده هرکدام جدا حمل
    // می‌شوند. برای قلمِ تازه (کلیدِ خالی) از برچسب کلید ساخته می‌شود، ولی
    // برای قلمِ موجود کلیدِ اصلی دست نمی‌خورد.
    const positions = rows.map((r) => {
      const label = r.label.trim();
      const key = r.positionKey.trim() || label;
      const costBasis = toLatinDigits(r.costBasis).trim();
      return {
        position_key: key,
        ...(r.kind === "symbol" ? { symbol: label } : { manual_label: label }),
        asset_class: r.assetClass,
        qty: r.qty.trim() === "" ? null : toLatinDigits(r.qty),
        unit: r.unit.trim(),
        ...(costBasis === "" ? {} : { cost_basis: costBasis }),
        as_of: r.asOf,
        title: r.title, ownership_pct: r.ownershipPct, valuation_mode: r.valuationMode,
        declared_value: r.declaredValue, currency: r.currency, valuation_source: r.valuationSource,
        valuation_as_of: r.valuationAsOf, valuation_status: r.valuationStatus,
      };
    });

    if (positions.some((p) => !p.position_key)) {
      setError("نام یا نماد هر قلم را وارد کنید.");
      return;
    }
    try { positions.forEach(normalisePosition); } catch (e) { setError(e instanceof Error ? e.message : "اطلاعات دارایی معتبر نیست."); return; }
    if (new Set(positions.map((p) => p.position_key)).size !== positions.length) {
      setError("یک قلم دوبار وارد شده است.");
      return;
    }

    saveLock.current = true;
    setSaving(true);
    try {
      pending.current ??= financialSaveAttempt("/api/portfolio/holdings", { positions, client_token: token, base_version: activeVersion ?? 0 });
      const outcome = await sendFinancialAttempt(pending.current, unresolved.current);
      if (outcome.status === "unknown") { unresolved.current = true; setUncertain(true); setError(outcome.message ?? "نتیجهٔ ثبت دریافت نشد. متن فرم حفظ و ویرایش موقتاً متوقف شد؛ همین ثبت را دوباره بررسی کنید."); return; }
      pending.current = null; unresolved.current = false; setUncertain(false);
      if (outcome.status === "rejected") { setToken(crypto.randomUUID()); setConflict(outcome.httpStatus === 409); setError(outcome.message); return; }
      completed.current = true;
      const json = outcome.receipt;
      setSaved(
        json.reused
          ? `همین ثبت قبلاً انجام شده بود — نسخهٔ ${toPersianDigits(json.version)} دوباره ساخته نشد.`
          : `نسخهٔ ${toPersianDigits(json.version)} با ${toPersianDigits(json.position_count)} قلم ذخیره شد.`
      );
      setToken(crypto.randomUUID());
      setReceiptUrl(`/dashboard/holdings?v=${json.version_id}`);
      if (editor.navigate()) {
        router.push(`/dashboard/holdings?v=${json.version_id}`);
        router.refresh();
      }
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  if (!ready) {
    return (
      <div
        className="flex items-start gap-2 rounded-xl px-4 py-3 text-sm"
        style={{ background: "var(--surface-2)", border: "1px solid var(--line)", color: "var(--text-2)" }}
      >
        <AlertCircle size={15} className="mt-0.5 shrink-0" />
        <span>
          دریافت دارایی انجام نشد. <button type="button" className="underline" onClick={() => router.refresh()}>تلاش دوباره برای دریافت دارایی</button>
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {showImport && <HoldingsImportPreview current={importCurrent ?? []} disabled={editingLocked || importCurrent === null || (activeVersion !== null && activeVersion !== latestVersion)} onApply={positions => {
        editRows(fromPositions(positions.map(positionFromStored)));
      }} />}
      {showImport && importCurrent === null && <p role="status">برای ورود فایل، ابتدا ردیف‌های نیمه‌کارهٔ فرم را تکمیل کنید؛ ورودی فعلی شما حفظ شده است.</p>}
      {/* ثبت */}
      <div className="card-elevated space-y-4 border-s-4 border-s-[var(--gold)] p-4 sm:p-6">
        <h3 className="font-display font-bold text-lg" style={{ color: "var(--heading)" }}>
          {historical ? "دارایی‌های ثبت‌شده در این نسخه" : "ثبت و اصلاح دارایی"}
        </h3>
        <details className="text-sm">
          <summary className="cursor-pointer">راهنمای مقدار و مالکیت</summary>
          <p className="text-sm leading-7">مقدار و ارزش اظهارشده، مربوط به کل قلم پیش از سهم مالکیت است. مثلاً دارایی ۱۰۰ میلیون تومانی با مالکیت ۵۰ درصد، ۵۰ میلیون تومان برای شما محاسبه می‌شود. برای ثبت فقط ارزش، روش «ارزش اظهارشده» را انتخاب و مقدار را خالی بگذارید. اصلاح، یک نسخهٔ تازه از دارایی و بدهی با هم می‌سازد.</p>
        </details>
        {historical && <p className="text-sm">در حال مشاهدهٔ سابقه هستید؛ برای اصلاح، <a className="underline" href="/dashboard/holdings">آخرین نسخه</a> را باز کنید.</p>}

        <div className="space-y-3">
          {rows.map((r, i) => (
            <fieldset key={i} id={r.positionKey ? `position-${r.positionKey}` : undefined} tabIndex={-1} className="scroll-mt-24 rounded-xl border p-4 space-y-3 target:ring-2 target:ring-[var(--gold)]" style={{ borderColor: "var(--line)" }}>
            <legend className="text-sm font-bold">{r.title || r.label || `دارایی ${toPersianDigits(i + 1)}`}</legend>
            <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end">
              <label className="md:col-span-2 space-y-1">
                <span className="block text-xs font-bold" style={{ color: "var(--text-2)" }}>
                  {r.kind === "symbol" ? "نماد" : "برچسب دستی"}
                </span>
                <input
                  className="input"
                  value={r.label}
                  onChange={(e) => patch(i, { label: e.target.value })}
                  disabled={editingLocked}
                  dir="rtl"
                  aria-label={r.kind === "symbol" ? "نماد دارایی" : "عنوان دارایی دستی"}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-bold" style={{ color: "var(--text-2)" }}>نوع</span>
                <select className="input" value={r.kind} disabled={editingLocked}
                  aria-label="نوع ثبت دارایی" onChange={(e) => patch(i, { kind: e.target.value as Row["kind"], valuationMode: e.target.value === "manual" ? "unpriced" : "market" })}>
                  <option value="symbol">نماد واقعی</option>
                  <option value="manual">دارایی دستی</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-bold" style={{ color: "var(--text-2)" }}>دسته</span>
                <select className="input" value={r.assetClass} disabled={editingLocked}
                  aria-label="دستهٔ دارایی"
                  onChange={(e) => patch(i, { assetClass: e.target.value })}>
                  {!ASSET_CLASSES.some(c => c === r.assetClass) && <option value={r.assetClass}>{assetLabel(r.assetClass)}</option>}
                  {ASSET_CLASSES.map((c) => (
                    <option key={c} value={c}>{ASSET_LABEL[c]}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-bold" style={{ color: "var(--text-2)" }}>مقدار</span>
                <input className="input" value={r.qty} inputMode="decimal" disabled={editingLocked} aria-label="مقدار کل دارایی"
                  onChange={(e) => patch(i, { qty: e.target.value })} />
              </label>
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1 space-y-1"><span className="block text-xs font-bold">واحد</span>
                <input className="input" value={r.unit} disabled={editingLocked}
                  aria-label="واحد"
                  onChange={(e) => patch(i, { unit: e.target.value })} /></label>
                <button type="button" aria-label="حذف قلم از نسخهٔ تازه" disabled={editingLocked}
                  onClick={() => editRows((rs) => rs.filter((_, j) => j !== i))}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg disabled:opacity-40"
                  style={{ border: "1px solid var(--line)", color: "var(--danger)" }}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1"><span className="text-xs">روش ارزش‌گذاری</span><select className="input w-full" value={r.valuationMode} disabled={editingLocked} onChange={e => patch(i, { valuationMode: e.target.value as Row["valuationMode"] })}><option value="market">قیمت بازار با منبع و تاریخ</option><option value="declared">ارزش اظهارشدهٔ کل قلم</option><option value="unpriced">قیمت ناموجود؛ قابل ثبت</option></select></label>
              {r.valuationMode === "declared" && <>
                <label className="space-y-1"><span className="text-xs">ارزش کل قلم پیش از سهم مالکیت</span><input className="input w-full" aria-label="ارزش کل قلم پیش از سهم مالکیت" inputMode="numeric" value={r.declaredValue} disabled={editingLocked} onChange={e => patch(i, { declaredValue: e.target.value })} /></label>
                <label className="space-y-1"><span className="text-xs">واحد پول ارزش اظهارشده</span><select className="input w-full" value={r.currency} disabled={editingLocked} onChange={e => patch(i, { currency: e.target.value as Row["currency"] })}><option value="IRT">تومان</option><option value="IRR">ریال (۱۰ ریال = ۱ تومان)</option></select></label>
                <label className="space-y-1"><span className="text-xs">منبع ارزش‌گذاری</span><input className="input w-full" value={r.valuationSource} disabled={editingLocked} onChange={e => patch(i, { valuationSource: e.target.value })} /></label>
                <label className="space-y-1"><span className="text-xs">تاریخ ارزش‌گذاری (میلادی)</span><input type="date" className="input w-full" value={r.valuationAsOf} disabled={editingLocked} onChange={e => patch(i, { valuationAsOf: e.target.value })} /></label>
                <label className="space-y-1"><span className="text-xs">وضعیت ارزش اظهارشده</span><select className="input w-full" value={r.valuationStatus} disabled={editingLocked} onChange={e => patch(i, { valuationStatus: e.target.value as Row["valuationStatus"] })}><option value="estimated">تخمینی</option><option value="valid">معتبر طبق منبع ثبت‌شده</option></select></label>
              </>}
            </div>
            <details className="rounded-lg border p-3">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-bold">جزئیات اختیاری · سهم شما {toPersianDigits(r.ownershipPct)}٪، عنوان و تاریخ ثبت</summary>
              <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="space-y-1"><span className="text-xs">عنوان اختیاری دارایی</span><input className="input w-full" value={r.title} disabled={editingLocked} maxLength={300} onChange={e => patch(i, { title: e.target.value })} /></label>
                <label className="space-y-1"><span className="text-xs">سهم مالکیت شما (درصد)</span><input className="input w-full" aria-label="سهم مالکیت شما (درصد)" inputMode="decimal" value={r.ownershipPct} disabled={editingLocked} onChange={e => patch(i, { ownershipPct: e.target.value })} /></label>
                <label className="space-y-1"><span className="text-xs">تاریخ ثبت مقدار (میلادی)</span><input type="date" className="input w-full" value={r.asOf} disabled={editingLocked} onChange={e => patch(i, { asOf: e.target.value })} /></label>
              </div>
            </details>
            </fieldset>
          ))}
        </div>

        <button type="button" onClick={() => editRows((rs) => [...rs, blank()])} disabled={editingLocked}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold" style={{ color: "var(--heading)", background: "var(--surface-2)" }}>
          <Plus size={13} /> افزودن قلم
        </button>

        {draft && <aside aria-live="polite" aria-atomic="true" aria-label="پیش‌نمایش دارایی" className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-4">
          <h4 className="font-bold">پیش‌نمایش با قیمت‌های در دسترس</h4>
          <p>ارزش سهم شما از اقلام قیمت‌دار · {draft.subtotal === null ? "قابل محاسبه نیست" : formatToman(draft.subtotal)}</p>
          <p className="text-sm">{toPersianDigits(draft.positions.length - draft.gaps.length)} از {toPersianDigits(rows.length)} قلم قیمت‌دار{(incompleteCount > 0 || duplicateCount > 0 || !draft.fullCoverage) && " · ارزش کل هنوز نامشخص است"}</p>
          {incompleteCount > 0 && <p className="text-sm">{toPersianDigits(incompleteCount)} قلم تکمیل نشده است</p>}
          {duplicateCount > 0 && <p className="text-sm">{toPersianDigits(duplicateCount)} قلم شناسهٔ تکراری دارند و از محاسبه کنار گذاشته شدند.</p>}
        </aside>}
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-current p-3 text-sm leading-7" style={{ color: "var(--danger-ink)" }}>
            <AlertCircle aria-hidden="true" size={16} className="mt-1 shrink-0" /> {error}
          </div>
        )}
        {receiptUrl && <p role="status" className="text-sm leading-7">در حال بازکردن نسخهٔ ثبت‌شده هستیم؛ خلاصه و سابقهٔ این صفحه هنوز مربوط به نسخهٔ قبلی‌اند.</p>}
        {saved && (
          <div role="status" className="flex items-center gap-2 rounded-xl px-4 py-3 text-sm"
            style={{ background: "rgba(21,128,61,0.08)", border: "1px solid rgba(21,128,61,0.25)", color: "var(--success)" }}>
            <CheckCircle2 size={15} /> {saved}
          </div>
        )}

        {conflict && <p role="alert">متن فرم شما حفظ شده است. پیش از ثبت دوباره، <a className="underline" href="/dashboard/holdings" target="_blank" rel="noopener noreferrer">نسخهٔ تازه را در صفحهٔ جدا بررسی کنید</a>؛ این فرم خودکار روی اطلاعات تازه نوشته نمی‌شود.</p>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={submit} disabled={saving || editor.locked || receiptUrl !== null || conflict || activeVersion !== null && activeVersion !== latestVersion} className="btn btn-gold min-h-11">
            <Save size={16} />
            {saving ? "در حال ذخیره..." : uncertain ? "بررسی دوبارهٔ همین ثبت" : "ذخیرهٔ نسخهٔ تازه"}
          </button>
          {editor.active && receiptUrl === null && <button className="btn btn-outline" type="button" onClick={cancel} disabled={saving || uncertain}>لغو تغییرات؛ بازگشت به نسخهٔ بازشده</button>}
        </div>
      </div>

      {/* بازکردن دوباره */}
      {history.length > 0 && (
        <div className="card-elevated p-6">
          <h3 className="flex items-center gap-2 font-display font-bold text-lg mb-3" style={{ color: "var(--heading)" }}>
            <History size={16} /> نسخه‌های تصویر مالی (دارایی و بدهی)
          </h3>
          <div className="space-y-2">
            {history.map((h) => (
              <a key={h.id} href={`?v=${h.id}`} aria-current={h.version === activeVersion ? "page" : undefined}
                className="flex items-center justify-between rounded-xl px-4 py-2.5 text-sm"
                style={{
                  background: h.version === activeVersion ? "var(--surface-3, var(--surface-2))" : "var(--surface-2)",
                  border: `1px solid ${h.version === activeVersion ? "var(--gold)" : "var(--line)"}`,
                }}>
                <span style={{ color: "var(--heading)" }}>
                  نسخهٔ {toPersianDigits(h.version)}
                  {h.version === activeVersion ? " — در حال نمایش" : ""}
                </span>
                <span style={{ color: "var(--text-3)" }}>{Number.isFinite(Date.parse(h.createdAt)) ? formatJalali(h.createdAt) : "تاریخ ثبت نامعلوم"}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {/* ریزِ داراییِ نسخهٔ انتخابی — مستقل از قیمت و هدف */}
      {activePositions.length > 0 && (
        <div className="card-elevated p-6">
          <h3 className="font-display font-bold text-lg mb-1" style={{ color: "var(--heading)" }}>
            ریز دارایی نسخهٔ {activeVersion === null ? "—" : toPersianDigits(activeVersion)}
          </h3>
          <p className="text-xs mb-4" style={{ color: "var(--text-3)" }}>
            این فهرست بدون نیاز به قیمت یا سبد هدف نمایش داده می‌شود. {historical ? "اقلام این نسخه فقط خواندنی‌اند." : "فرم بالا هم از همین اقلام پر شده تا بتوانید نسخهٔ اصلاحی بسازید."}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ color: "var(--text-2)" }}>
                  <th className="text-right py-2 font-bold">قلم</th>
                  <th className="text-right py-2 font-bold">نوع</th>
                  <th className="text-right py-2 font-bold">دسته</th>
                  <th className="text-right py-2 font-bold">مقدار</th>
                  <th className="text-right py-2 font-bold">تاریخ</th>
                </tr>
              </thead>
              <tbody>
                {activePositions.map((p) => (
                  <tr key={p.positionKey} style={{ borderTop: "1px solid var(--line)" }}>
                    <td className="py-2" style={{ color: "var(--heading)" }}>
                      {p.symbol ?? p.manualLabel ?? p.positionKey}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-3)" }}>
                      {p.symbol ? "نماد" : "دستی"}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-2)" }}>
                      {assetLabel(p.assetClass)}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-2)" }}>
                      {p.qty === null ? "فقط ارزش اظهارشده" : `${toPersianDigits(p.qty)} ${p.unit}`}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-3)" }}>
                      {formatJalali(p.asOf)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* مقایسه */}
      {showComparison && <div className="card-elevated p-6">
        <h3 className="font-display font-bold text-lg mb-3" style={{ color: "var(--heading)" }}>
          مقایسه با سبد هدف
        </h3>

        {notes.map((n, i) => (
          <p key={i} className="flex items-start gap-2 text-xs mb-3" style={{ color: "var(--text-3)" }}>
            <Info size={13} className="mt-0.5 shrink-0" />
            <span>{n}</span>
          </p>
        ))}

        {!definitive && gaps.length > 0 && (
          <div className="rounded-xl px-4 py-3 text-sm mb-4"
            style={{ background: "var(--surface-2)", border: "1px solid var(--line)", color: "var(--text-2)" }}>
            <div className="font-bold mb-1">پوشش قیمت ناقص است</div>
            <ul className="space-y-1 text-xs">
              {gaps.map((g) => (
                <li key={g.positionKey}>«{g.positionKey}» — {g.detail}</li>
              ))}
            </ul>
            <div className="mt-2 text-xs">
              تا کامل‌شدن پوشش، مقدار قطعی بازتوازن محاسبه نمی‌شود.
            </div>
          </div>
        )}

        {comparison.length === 0 ? (
          <p className="py-6 text-center text-sm" style={{ color: "var(--text-3)" }}>
            {targetFailed ? "دریافت سبد هدف انجام نشد؛ وضعیت آن نامعلوم است." : "مقایسه در دسترس نیست؛ توضیح بالا را بررسی کنید."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ color: "var(--text-2)" }}>
                  <th className="text-right py-2 font-bold">دسته</th>
                  <th className="text-right py-2 font-bold">وزن فعلی</th>
                  <th className="text-right py-2 font-bold">وزن هدف</th>
                  <th className="text-right py-2 font-bold">اختلاف</th>
                  <th className="text-right py-2 font-bold">تغییر لازم</th>
                </tr>
              </thead>
              <tbody>
                {comparison.map((r) => (
                  <tr key={r.assetClass} style={{ borderTop: "1px solid var(--line)" }}>
                    <td className="py-2" style={{ color: "var(--heading)" }}>
                      {assetLabel(r.assetClass)}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-2)" }}>
                      {r.currentWeightPct === null ? "—" : `${toPersianDigits(r.currentWeightPct.toFixed(1))}٪`}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-2)" }}>
                      {toPersianDigits(r.targetWeightPct)}٪
                    </td>
                    <td className="py-2" style={{ color: "var(--text-2)" }}>
                      {r.deltaPercentagePoints === null
                        ? "—"
                        : `${toPersianDigits(r.deltaPercentagePoints.toFixed(1))} واحد`}
                    </td>
                    <td className="py-2" style={{ color: "var(--text-2)" }}>
                      {r.valueDelta === null ? "—" : formatToman(r.valueDelta)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {totalValue !== null && (
              <p className="text-xs mt-3" style={{ color: "var(--text-3)" }}>
                ارزش پوشش‌داده‌شده: {formatToman(totalValue)}
              </p>
            )}
          </div>
        )}
      </div>}
    </div>
  );
}
