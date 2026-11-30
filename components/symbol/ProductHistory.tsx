"use client";
import React, {useMemo,useState} from "react";
import type {CodalN30Data} from "@/lib/fundamental/types";
import {productHistory} from "@/lib/core/product-history";
import {toPersianDigits} from "@/lib/format";

export default function ProductHistory({reports}:{reports:CodalN30Data[]}){
  const today=new Intl.DateTimeFormat("en-US-u-ca-persian",{timeZone:"Asia/Tehran",year:"numeric",month:"numeric"}).formatToParts(new Date());
  const year=Number(today.find(part=>part.type==="year")!.value);
  const month=Number(today.find(part=>part.type==="month")!.value);
  const end=(month===1?year-1:year)+"-"+String(month===1?12:month-1).padStart(2,"0");
  const {periods,series}=useMemo(()=>productHistory(reports,end),[reports,end]);
  const [choice,setChoice]=useState("");
  const entries=[...series.entries()];
  if(!entries.length) return <p>برای تاریخچهٔ محصول، هنوز ردیفی با بازار و واحد مستند در دسترس نیست.</p>;
  const selected=series.has(choice)?choice:entries[0][0];
  const item=series.get(selected)!;
  const fmt=(n:number|null|undefined)=>n==null?"—":n.toLocaleString("fa-IR",{maximumFractionDigits:6});
  return <details className="card p-4" id="product-history">
    <summary className="cursor-pointer font-bold">تاریخچهٔ ۲۴ ماههٔ محصولات</summary>
    <label className="my-3 block">محصول، بازار و واحد <select className="max-w-full" value={selected} onChange={e=>setChoice(e.target.value)}>
      {entries.map(([key,v])=><option key={key} value={key}>{v.name} · {v.market} · {v.unit}</option>)}</select></label>
    <div className="overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr>
      {["ماه","تولید ("+item.unit+")","مقدار فروش ("+item.unit+")","نرخ (ریال/"+item.unit+")"].map(v=><th className="p-2" key={v}>{v}</th>)}
    </tr></thead><tbody>{periods.map(period=>{
      const v=item.months.get(period);
      return <tr key={period} className="border-t"><th scope="row" className="p-2">{toPersianDigits(period)}</th>
        {[v?.production,v?.sales,v?.rate].map((n,i)=><td key={i} className="p-2 tabular-nums">{fmt(n)}</td>)}</tr>;
    })}</tbody></table></div>
    <p className="text-xs">خط تیره یعنی برای آن مقدار عدد قابل‌تأیید موجود نیست.</p>
  </details>;
}
