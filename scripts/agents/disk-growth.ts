import type { StatsFs } from 'node:fs';
import type { AgentCheck } from '../../lib/intelligence/operational-agents';

// Two bounded index lookups, using the existing monitor history and role.
export const historySql = `SELECT coalesce(json_agg(s.check_row),'[]'::json) FROM (VALUES (1),(7)) AS days(n)
CROSS JOIN LATERAL (
 SELECT jsonb_path_query_first(report,'$.checks[*] ? (@.key == "capacity_trend")') AS check_row FROM public.site_agent_runs
 WHERE role='site_monitor' AND created_at BETWEEN now()-make_interval(days=>days.n)-interval '30 min'
 AND now()-make_interval(days=>days.n)+interval '30 min'
 ORDER BY created_at DESC LIMIT 1
) s`;

type FS = Pick<StatsFs, 'bsize'|'blocks'|'bfree'|'bavail'|'files'|'ffree'>;
const day = 86400000;
export function checkGrowth(read:()=>FS, history:()=>unknown, now=Date.now()):AgentCheck {
  const base={key:'capacity_trend',label:'رشد مصرف فضای مشترک'};
  try {
    const {bsize,blocks,bfree,bavail,files,ffree}=read();
    const available=bsize*bavail, capacity=bsize*(blocks-bfree+bavail);
    if (![available,capacity,bsize,blocks,bfree,bavail,files,ffree].every(Number.isSafeInteger) ||
        bsize<=0 || blocks<bfree || bfree<bavail || bavail<0 || capacity<=0 || files<=0 || ffree<0 || ffree>files) throw Error();
    const sample={...base,available,capacity,at:now};
    let past:unknown;
    try { past=history(); } catch { past=null; }
    const rates:number[]=[];
    for (const p of Array.isArray(past)?past:[]) {
      if(p?.key!==base.key || p.capacity!==capacity || !Number.isSafeInteger(p.available) ||
         p.available<0 || p.available>capacity || !Number.isSafeInteger(p.at)) continue;
      const days=(now-p.at)/day;
      if(Math.min(Math.abs(days-1),Math.abs(days-7))>1/24) continue;
      rates.push((p.available-available)/days);
    }
    const rate=Math.max(0,...rates);
    const reserve=Math.max(2*1024**3,capacity*.10);
    const daysLeft=rate>0 ? Math.max(0, Math.floor((available-reserve)/rate)) : Infinity;
    const severity=available<=reserve || ffree/files<=.10 || daysLeft<=7 ? 'failed'
      : available/capacity<=.25 || ffree/files<=.25 || daysLeft<=30 || available-rate*90<=capacity*.20 ? 'stale'
      : rates.length ? 'ok' : 'unknown';
    const fmt=(n:number)=>n.toLocaleString('fa-IR',{maximumFractionDigits:1});
    const info=!rates.length ? 'مبنای معتبر روزانه یا هفتگی در دسترس نیست.' : rate===0 ? 'رشد خالص مثبت در نمونه‌های موجود دیده نشد.'
      : 'بیشترین رشد روزانهٔ مشاهده‌شده '+fmt(rate/1048576)+' مبی‌بایت، تا مرز بحرانی حدود '+fmt(daysLeft)+' روز.';
    return {...sample,state:severity,detail:'مصرف فضا '+fmt((1-available/capacity)*100)+'٪، مصرف شناسهٔ فایل '+fmt((1-ffree/files)*100)+'٪. '+info};
  } catch { return {...base,state:'unknown',detail:'شمارنده‌های ظرفیت قابل اتکا نیستند.'}; }
}