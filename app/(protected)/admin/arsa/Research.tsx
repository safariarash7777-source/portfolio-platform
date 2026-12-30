"use client";

import { useState } from "react";
import { BookOpen, LineChart, FileClock, ExternalLink, LockKeyhole } from "lucide-react";
import s from "./Research.module.css";

type Month = {
  day: string;
  value: number;
  cum: number | null;
  rows: {
    product: string;
    market: string;
    unit: string;
    quantity: number | null;
    rate: number | null;
    amount: number | null;
  }[];
};
type Point = {
  period: string;
  value: number | null;
  change: number | null;
  acc: number | null;
  derived: boolean;
  partial: boolean;
  cell: string;
};
export type ResearchData = {
  companies: {
    issuer: string;
    months: Month[];
    effects: number[] | null;
    issues: string[];
    carry: number | null;
  }[];
  series: { name: string; points: Point[] }[];
  history: { period: string; base: number; revision: number }[];
  document: { href: string; id: string };
};

const months = "فروردین اردیبهشت خرداد تیر مرداد شهریور مهر آبان آذر دی بهمن اسفند".split(" ");
const effects = ["مقدار", "بازار", "ترکیب محصولات", "نرخ", "خدمات", "مانده"];
const fa = (n: number | null, digits = 0, signed = false) => n == null ? "—" :
  n.toLocaleString("fa-IR", { maximumFractionDigits: digits, signDisplay: signed ? "exceptZero" : "auto" });
const month = (day: string) => {
  const [y, m] = day.split("-").map(Number);
  return months[m - 1] + " " + String(y).replace(/\d/g, d => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
};
const tone = (n: number) => n > 0 ? s.up : n < 0 ? s.down : "";

function Choices({ names, index, select, label }: {
  names: string[]; index: number; select: (i: number) => void; label: string;
}) {
  return <div className={s.choices} role="group" aria-label={label}>
    {names.map((name, i) => <button key={name} type="button" aria-pressed={i === index}
      onClick={() => select(i)}>{name}</button>)}
  </div>;
}

function Rows({ report }: { report: Month }) {
  return <details>
    <summary>ریز فروش {month(report.day)}</summary>
    {report.rows.map((r, i) => <div key={i} className={s.row}>
      <strong>{r.product} · {r.market}</strong>
      <bdi>{fa(r.amount)} میلیون ریال</bdi>
      <small>مقدار {fa(r.quantity, 4)} {r.unit} · نرخ {fa(r.rate, 2)} ریال بر {r.unit}</small>
    </div>)}
  </details>;
}

function Sales({ data, index }: { data: ResearchData; index: number }) {
  const company = data.companies[index];
  const [a, b] = company.months;
  const delta = a.value - b.value;
  const growth = b.value > 0 ? delta * 100 / b.value : null;
  const peak = Math.max(a.value, b.value, 1);
  return <article>
    <header className={s.line}>
      <h2>{company.issuer} · فروش {month(a.day)}</h2>
      <small>میلیون ریال</small>
    </header>
    <div className={s.summary}>
      <strong>{fa(a.value)}</strong>
      {growth !== null && <b className={tone(growth)}><bdi dir="ltr">{fa(growth, 2, true)}٪</bdi></b>}
      <small>نسبت به {month(b.day)}</small>
    </div>
    {[a, b].map((x, i) => <div className={s.bar} key={x.day}>
      <span>{month(x.day)}</span>
      <div><i style={{ width: Math.max(0, x.value / peak * 100) + "%", background: i ? "var(--data-2)" : "var(--data-1)" }} /></div>
      <bdi>{fa(x.value)}</bdi>
    </div>)}
    <details>
      <summary>فرمول و منشأ مبلغ فروش</summary>
      <p>اختلاف دو ماه برابر با <bdi dir="ltr">{fa(delta, 0, true)}</bdi> میلیون ریال است. برای محاسبهٔ درصد تغییر، اختلاف را بر مبلغ ماه قبل تقسیم و در صد ضرب می‌کنیم. مبنای صفر یا منفی قابل مقایسه نیست.</p>
      <p>فروش تجمعی {month(b.day)} معادل {fa(b.cum)} و فروش تجمعی {month(a.day)} معادل {fa(a.cum)} میلیون ریال است.</p>
      {index === 0 ? <>
        <p>طبق گزارش ناشر، تعدیل نرخ فروش دوره‌های قبل در خانهٔ <bdi>I20</bdi> معادل {fa(company.carry)} میلیون ریال است. این تعدیل فقط در رقم تجمعی <bdi>U20</bdi> محاسبه می‌شود. مبلغ فروش ماه در خانهٔ <bdi>Q20</bdi> ثبت شده است.</p>
        <a className={s.link} href={data.document.href} target="_blank" rel="noopener noreferrer">
          سند کدال {data.document.id} <ExternalLink size={16} aria-hidden />
        </a>
      </> : <p>منبع ارقام، گزارش‌های ماهانهٔ ذخیره‌شدهٔ نماد است. اختلاف رقم تجمعی با جمع سادهٔ ماه جاری و تجمعی قبلی برابر با <bdi dir="ltr">{fa(company.carry, 0, true)}</bdi> میلیون ریال است. علت اختلاف مستقلاً تأیید نشده است.</p>}
    </details>
    {company.issues.map(issue => <p key={issue} className={s.note}>{issue}</p>)}
    {company.effects && <details open>
      <summary>سهم عوامل در تغییر فروش</summary>
      <dl className={s.metrics}>
        {company.effects.map((v, i) => <div key={i}>
          <dt>{effects[i]}</dt><dd className={tone(v)} dir="ltr">{fa(v, 3, true)}</dd>
        </div>)}
      </dl>
      <small>ارقام به میلیون ریال و گرد شده‌اند. مانده برابر با اختلاف رسمی دو ماه، پس از کسر پنج اثر محاسبه‌شده است.</small>
    </details>}
    <Rows report={a} />
    <Rows report={b} />
  </article>;
}

function ordinal(period: string) {
  const [year, m] = period.split("-").map(Number);
  return year * 12 + m;
}

function Trend({ series }: { series: ResearchData["series"][number] }) {
  const { points, name } = series;
  const first = points[0];
  const last = points[points.length - 1];
  const range = ordinal(last.period) - ordinal(first.period);
  const values = points.flatMap(p => p.value == null ? [] : [p.value]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (p: Point) => range ? 12 + 536 * (ordinal(p.period) - ordinal(first.period)) / range : 280;
  const y = (v: number) => max === min ? 75 : 136 - 122 * (v - min) / (max - min);
  return <article>
    <header className={s.line}><h2>{name}</h2><small>برگهٔ نرخ‌ها · درصد</small></header>
    <div className={s.summary}>
      <strong>{fa(last.value, 6)}٪</strong><span>{month(last.period)}</span>
      {last.partial && <small className={s.note}>دوره ناقص است</small>}
    </div>
    <svg className={s.plot} viewBox="0 0 560 150" role="img" aria-label={"روند " + name + " به درصد"}>
      {[14, 75, 136].map(h => <path key={h} d={"M0 " + h + "h560"} stroke="var(--line)" strokeDasharray="4 4" />)}
      {points.map((p, i) => {
        if (p.value == null) return null;
        const prev = points[i - 1];
        return <g key={p.period}>
          {prev?.value != null && ordinal(p.period) - ordinal(prev.period) === 1 &&
            <line x1={x(prev)} x2={x(p)} y1={y(prev.value)} y2={y(p.value)} stroke="currentColor" strokeWidth="3" />}
          <circle cx={x(p)} cy={y(p.value)} r={p.partial ? 6 : 4} fill={p.partial ? "var(--data-2)" : "currentColor"}>
            <title>{month(p.period)} · {fa(p.value, 6)}٪</title>
          </circle>
        </g>;
      })}
    </svg>
    <div className={s.line} dir="ltr">
      <small dir="rtl">{month(first.period)}</small>
      {range > 0 && <small dir="rtl">{month(last.period)}</small>}
    </div>
    <p>{range === 0 && "با یک مشاهده نمی‌توان روند را تعیین کرد. "}زمان انتشار داده‌ها مشخص نیست. تغییر و شتاب بر حسب واحد درصد هستند. خط تیره یعنی مقدار موجود نیست.</p>
    <div className={s.scroll} tabIndex={0} role="region" aria-label={"جدول " + name}>
      <table>
        <thead><tr>{["دوره", "نرخ ٪", "تغییر", "شتاب", "وضعیت", "خانه"].map(t => <th key={t} scope="col">{t}</th>)}</tr></thead>
        <tbody>{points.slice().reverse().map(p => <tr key={p.period}>
          <th scope="row">{month(p.period)}{p.partial && " · ناقص"}</th>
          <td>{fa(p.value, 6)}</td>
          <td dir="ltr">{fa(p.change, 6, true)}</td>
          <td dir="ltr">{fa(p.acc, 6, true)}</td>
          <td>{p.derived ? "مشتق‌شده" : "تأییدنشده"}</td>
          <td>{p.cell}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </article>;
}

export default function Research({ data }: { data: ResearchData }) {
  const [section, setSection] = useState(0);
  const [issuer, setIssuer] = useState(0);
  const [series, setSeries] = useState(0);
  return <div className={s.arsa} dir="rtl">
    <div className={s.hero}>
      <div><LockKeyhole size={15} aria-hidden /> خصوصی · فقط خواندنی</div>
      <h1>مرکز پژوهش آرسا</h1>
      <p>داده‌های واقعی ذخیره‌شده‌اند. به‌روزرسانی زنده فعال نیست.</p>
    </div>
    <noscript><p>برای تغییر شرکت، دیدن نمودارها و خروج از حساب، جاوااسکریپت مرورگر را فعال کنید.</p></noscript>
    <div className={s.menu} role="group" aria-label="بخش پژوهش">
      {[BookOpen, LineChart, FileClock].map((Icon, i) =>
        <button type="button" aria-pressed={section === i} onClick={() => setSection(i)} key={i}>
          <Icon size={18} aria-hidden />{["فروش شرکت‌ها", "نرخ‌ها", "اصلاحیه‌ها"][i]}
        </button>)}
    </div>
    {section === 0 && <>
      <Choices names={data.companies.map(c => c.issuer)} index={issuer} select={setIssuer} label="نماد شرکت" />
      <Sales data={data} index={issuer} key={issuer} />
    </>}
    {section === 1 && <>
      <Choices names={data.series.map(c => c.name)} index={series} select={setSeries} label="سری اقتصادی" />
      <Trend series={data.series[series]} key={series} />
    </>}
    {section === 2 && <article>
      <h2>کطبس · مقایسهٔ نسخه‌ها</h2>
      <p>مبلغ فروش در دو نسخهٔ ذخیره‌شده به میلیون ریال نمایش داده می‌شود. تاریخ‌ها میلادی‌اند. پیوند رسمی اصلاحیه و علت تفاوت تأیید نشده‌اند.</p>
      {data.history.map(h => <details key={h.period} open>
        <summary><bdi dir="ltr">{h.period}</bdi></summary>
        <dl className={s.metrics}>
          <div><dt>اولیه</dt><dd>{fa(h.base)}</dd></div>
          <div><dt>اصلاحی</dt><dd>{fa(h.revision)}</dd></div>
          <div><dt>اختلاف</dt><dd dir="ltr">{fa(h.revision - h.base, 0, true)}</dd></div>
        </dl>
      </details>)}
    </article>}
    <footer>پیش‌بینی ثبت نشده است. برای انتساب معاملات به درآمد آینده، شواهد تحویل و زمان تحقق درآمد کافی نیست.</footer>
  </div>;
}
