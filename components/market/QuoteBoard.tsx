"use client";

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Activity, Star, SlidersHorizontal, ArrowDownRight, ArrowUpLeft, Bitcoin, ChevronDown, ChevronLeft, ChevronRight, CircleDollarSign, Coins, Gem, RefreshCw, Search, Wallet } from "lucide-react";
import { acceptsQuoteTick, quoteDirection, quoteGroups, QUOTE_ORDER, type QuoteBubbleAbsence, type QuoteBoardFeed, type QuoteGroup, type Quote } from "@/lib/quote-board";
import {decodeQuotePreferences, DEFAULT_PREFS, DEFAULT_VIEW, filterQuoteDisplay, PRICE_FILTER_GROUPS, quotePinKey, type QuoteView} from "@/lib/quote-display";
import type { HomeMarketSummary } from "@/lib/public-design/home-market-summary";
import type { TrendPoint } from "@/lib/core/trend";
import s from "./QuoteBoard.module.css";

const names: Record<string,string> = {USD:"دلار آزاد", IR_GOLD_18K:"طلای ۱۸ عیار", IR_COIN_EMAMI:"سکهٔ امامی"};
const unitNames: Record<string,string> = { USD:"هر دلار", IR_GOLD_18K:"هر گرم", IR_COIN_EMAMI:"هر قطعه", bitcoin:"هر بیت‌کوین" };
const icons = { USD:Wallet, IR_GOLD_18K:Gem, IR_COIN_EMAMI:Coins, bitcoin:Bitcoin };
const f = (v: number, precision = 0) => new Intl.NumberFormat("fa-IR", {maximumFractionDigits: precision}).format(v);
const signed = (v: number, p = 0) => (v > 0 ? "+" : v < 0 ? "−" : "") + f(Math.abs(v),p);
const fmt = (v: number, q: Quote) => f(v, q.unit === "usd" ? 2 : 0);
const REFRESH = 30_000;
const PAGE = 8;
type Motion = Record<string,{direction:"up"|"down"; seq:number}>;

function RollingPrice({value, quote, animate, delay}: {value:number;quote:Quote;animate:boolean;delay:number}) {
  const [pair,setPair]=useState({before:value,after:value});
  if(pair.after!==value) setPair({before:pair.after,after:value});
  const current=fmt(value,quote), previous=fmt(pair.before,quote);
  const tone=value>pair.before ? "up":"down";
  return <bdi dir="ltr" data-testid="quote-number" aria-label={animate ? current + (tone==="up" ? " · قیمت بالاتر رفت" : " · قیمت پایین آمد") : current} data-tick={animate?tone:undefined}>
    {Array.from(current,(digit,i)=>{
      const old=previous[i+previous.length-current.length];
      if(!animate || old===digit || !/[۰-۹]/.test(digit)) return digit;
      return <span key={current+"-"+i} className={s.digit} data-direction={tone} style={{animationDelay:delay+"ms"}}>
        <span className={s.enterDigit} style={{animationDelay:delay+"ms"}}>{digit}</span>
      </span>;
    })}
  </bdi>;
}

function Spark({points, large = false, tone = "neutral"}: {points:TrendPoint[];large?:boolean;tone?:string}) {
  const id = useId();
  if(points.length < 2) return <div className={s.nochart}>روند قابل نمایش نیست</div>;
  const v = points.map(a=>a.price), lo = Math.min(...v), hi = Math.max(...v);
  const H = large ? 106 : 52, W = 300, pad = large ? 8 : 5;
  const xy = v.map((p,i)=>[pad+(W-2*pad)*i/(v.length-1), lo === hi ? H/2 : H-pad-(H-2*pad)*(p-lo)/(hi-lo)]);
  const line = xy.map(([x,y],i)=>`${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const [x,y] = xy.at(-1)!;
  return <svg role="img" aria-label="روند روزانهٔ قیمت" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={s.spark} data-tone={tone}>
    <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="currentColor" stopOpacity=".17"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
    {(large ? [.2,.45,.7,.95] : [.93]).map(n=><line key={n} x1="0" x2={W} y1={n*H} y2={n*H} className={s.gridline}/>)}
    <path d={`${line} L${x} ${H} L${pad} ${H}Z`} fill={`url(#${id})`} />
    <path d={line} fill="none" stroke="currentColor" strokeWidth={large ? "2.2" : "1.6"} vectorEffect="non-scaling-stroke"/>
    <circle cx={x} cy={y} r="2.4" fill="currentColor"/>
  </svg>;
}

export default function QuoteBoard({ initial = null, scope = "all", preview = false, onSummary }: {initial?:QuoteBoardFeed|null;scope?:"all"|"domestic";preview?:boolean;onSummary?:(summary: HomeMarketSummary)=>void}) {
  const [feed,setFeed] = useState<QuoteBoardFeed|null>(initial);
  const [status,setStatus] = useState<"loading"|"ok"|"failed">(initial ? "ok" : "loading");
  const [group,setGroup] = useState<QuoteGroup>("gold"), [query,setQuery] = useState(""), [page,setPage] = useState(0);
  const [open,setOpen] = useState<string|null>(null);
  const [motion,setMotion] = useState<Motion>({});
  const [btcHistory,setBtcHistory] = useState<TrendPoint[]>([]);
  const [simulated,setSimulated] = useState(false);
  const [prefs,setPrefs]=useState(DEFAULT_PREFS);
  const [prefsReady,setPrefsReady]=useState(false);
  const [showFilters,setShowFilters]=useState(false);
  const [tableHistory,setTableHistory]=useState<{key:string;data:Record<string,TrendPoint[]>}>({key:"",data:{}});
  useEffect(()=>{
    try {setPrefs(decodeQuotePreferences(localStorage.getItem("arash.market-view.v1")));} catch {}
    setPrefsReady(true);
  },[]);
  useEffect(()=>{
    if(prefsReady)try {localStorage.setItem("arash.market-view.v1",JSON.stringify(prefs));} catch {}
  },[prefs,prefsReady]);
  const last = useRef<QuoteBoardFeed|null>(initial), seq = useRef(0);
  const master = useId();
  const accept = useCallback((next:QuoteBoardFeed,demo = false)=>{
    const previous = new Map(quoteGroups(last.current).flatMap(g=>g.rows.map(q=>[q.id,q] as const)));
    // Missing families are not relabelled as current and do not trigger animation.
    const fresh = quoteGroups(next).flatMap(g=>g.rows.filter(q=>{
      return demo || acceptsQuoteTick(next,g.id,q,previous.get(q.id));
    }));
    const changed:Motion = {};
    for(const q of fresh){
      const direction = quoteDirection(previous.get(q.id)?.price,q.price);
      if(direction) changed[q.id] = {direction,seq: ++seq.current};
    }
    last.current = next; setFeed(next); setMotion(changed); setStatus("ok");
  },[]);
  useEffect(()=>{
    if(preview) return;
    let alive=true, busy=false, nextTrendRead=onSummary ? Date.now()+REFRESH : 0;
    const controller=new AbortController();
    const pull=async()=>{
      if(busy || !navigator.onLine || document.visibilityState==="hidden")return;
      busy=true;
      try{
        const withTrends = Date.now() >= nextTrendRead;
        const res=await fetch("/api/market?quoteTrends="+Number(withTrends)+(onSummary?"&headline=1":"")+(scope==="domestic"?"&quoteScope=domestic":"&quoteScope=board"),{signal:controller.signal,cache:"no-store"});
        if(!res.ok)throw new Error("quote request failed");
        const next=await res.json() as QuoteBoardFeed & { headline?: HomeMarketSummary };
        if(!alive)return;
        if(next.headline?.hasSnapshot) onSummary?.(next.headline);
        if(quoteGroups(next).some(g=>g.rows.length)){
          if(withTrends) nextTrendRead=Date.now()+300_000;
          else next.quoteTrends=last.current?.quoteTrends;
          accept(next);
        }
        else setStatus("failed");
      }catch{if(alive)setStatus("failed");}
      finally{busy=false;}
    };
    void pull(); const timer=setInterval(pull,REFRESH);
    return ()=>{alive=false;controller.abort();clearInterval(timer);};
  },[accept,preview,scope,onSummary]);
  useEffect(()=>{
    if(preview || scope==="domestic")return;
    const controller=new AbortController();
    void fetch("/api/market/ohlc?id=bitcoin",{signal:controller.signal}).then(r=>r.ok?r.json():null).then((r:{candles?:{time:number;close:number}[]}|null)=>{
      const byDay=new Map<string,number>();
      for(const c of (r?.candles??[]).slice().sort((a,b)=>a.time-b.time)){
        if(!Number.isFinite(c.time)|| !Number.isFinite(c.close)||c.close<=0)continue;
        byDay.set(new Date(c.time*1000).toISOString().slice(0,10),c.close);
      }
      if(!controller.signal.aborted)setBtcHistory([...byDay].slice(-12).map(([date,price])=>({date,price})));
    }).catch(()=>{});
    return ()=>controller.abort();
  },[preview,scope]);
  useEffect(()=>{
    if(!Object.keys(motion).length)return;
    const timer=setTimeout(()=>setMotion({}),1900);
    return ()=>clearTimeout(timer);
  },[motion]);

  const groups=useMemo(()=>quoteGroups(feed).filter(g=>scope==="all" || ["gold","currency"].includes(g.id)),[feed,scope]);
  const active=groups.find(g=>g.id===group) ?? groups[0];
  const filterKey=(v:string)=>v.toLowerCase().replace(/[يك]/g,x=>x==="ي"?"ی":"ک").replace(/\u200c/g," ").trim();
  const matches=active.rows.filter(q=>filterKey(`${q.faName} ${q.id} ${names[q.id]??""} ${q.symbol??""}`).includes(filterKey(query)));
  const primary=active.id==="gold"?["IR_GOLD_18K","IR_COIN_EMAMI"]:active.id==="currency"?["USD"]:active.id==="crypto"?["bitcoin"]:[];
  const {rows:found,invalid}=filterQuoteDisplay([...primary.flatMap(id=>matches.filter(q=>q.id===id)),...matches.filter(q=>!primary.includes(q.id))],active.id,prefs);
  const view=prefs.views[active.id]??DEFAULT_VIEW;
  const pFilter=PRICE_FILTER_GROUPS.has(active.id);
  const filtersActive=view.direction!=="all"||view.sort!=="default"||(pFilter&&Boolean(view.min||view.max));
  const changeView=(patch:Partial<QuoteView>)=>{setPrefs(old=>({...old,views:{...old.views,[active.id]:{...(old.views[active.id]??DEFAULT_VIEW),...patch}}}));setPage(0);};
  const togglePin=(id:string)=>{
    const key=quotePinKey(active.id,id);
    setPrefs(old=>({...old,pins:old.pins.includes(key)?old.pins.filter(k=>k!==key):[...old.pins,key].slice(-300)}));
    if(prefs.favoritesOnly)setPage(0);
  };
  const lastPage=Math.max(0,Math.ceil(found.length/PAGE)-1), shownPage=Math.min(page,lastPage);
  const visibleRows=found.slice(shownPage*PAGE,(shownPage+1)*PAGE);
  const historyKey=(pFilter&&prefs.showTrend&&!preview)?[...new Set(visibleRows.map(q=>q.id).filter(id=>id.length<=48&&/^[\p{L}\p{N} ._\-\u200c]+$/u.test(id)))].sort().join("|"):"";
  useEffect(()=>{
    if(!historyKey || document.visibilityState==="hidden")return;
    const ctl=new AbortController();
    const timer=setTimeout(()=>{
      const params=new URLSearchParams();
      for(const id of historyKey.split("|"))params.append("symbol",id);
      void fetch("/api/market/row-trends?"+params.toString(),{signal:ctl.signal}).then(r=>r.ok?r.json():null)
        .then((payload:{series?:{id:string;points:TrendPoint[]}[]}|null)=>{
          if(!ctl.signal.aborted)setTableHistory({key:historyKey,data:Object.fromEntries((payload?.series??[]).map(x=>[x.id,x.points]))});
        }).catch(()=>{});
    },320);
    return ()=>{clearTimeout(timer);ctl.abort();};
  },[historyKey]);
  const byId = new Map(groups.flatMap(g=>g.rows.map(q=>[q.id,q] as const)));
  const featured = QUOTE_ORDER.map(id=>byId.get(id)).filter((q):q is Quote=>!!q);
  const trends = new Map((feed?.quoteTrends ?? []).map(t=>[t.id,t.points.slice(-12)]));
  const states = feed?.availability?.iran?.families;
  const issue = status === "failed" ? feed ? "دریافت جدید ناموفق · قیمت‌های ذخیره‌شده" : "دادهٔ قیمت در دسترس نیست"
    : status==="loading" ? "در حال دریافت قیمت‌ها" : featured.some(q=>q.id==="bitcoin" ? feed?.availability?.global?.state!=="ready" : states?.[q.id==="USD"?"currency":"gold"]?.state!=="ready") ? "بخشی از قیمت‌ها ذخیره‌شده‌اند" : "قیمت‌های بازار";

  function demonstrate(){
    if(!initial)return;
    if(simulated){accept(initial); setSimulated(false);return;}
    const plus: Record<string,number> = {USD:470,IR_GOLD_18K:-62500,IR_COIN_EMAMI:185000,bitcoin:-40};
    const move=(q:Quote)=>({...q, price:q.price+(plus[q.id]??0)});
    accept({...initial,ir:{...initial.ir,gold:initial.ir?.gold?.map(move),currency:initial.ir?.currency?.map(move)},crypto:initial.crypto?.map(move)},true);
    setSimulated(true);
  }
  function bubble(id:string) {
    if(id!=="IR_GOLD_18K" && id!=="IR_COIN_EMAMI")return null;
    const b=feed?.quoteBubbles?.[id];
    return <div className={s.bubble}>
      <span><i aria-hidden/> حباب {b && <strong dir="ltr">{signed(b.percent,2)}٪</strong>} {b?.quality==="stored" && <small>· بر پایهٔ دادهٔ ذخیره‌شده</small>}</span>
      {b ? <span className={s.bubbleValue} title={b.basis==="world-spot"?"نسبت به ارزش طلای ۱۸ با اونس و دلار آزاد":"نسبت به ارزش طلای خالص سکه با طلای ۱۸ داخلی"}><bdi dir="ltr">{signed(b.amount)}</bdi> <small>تومان</small></span>
        : <small>ورودی هم‌زمان در دسترس نیست</small>}
    </div>;
  }
  const bubbleAbsence:Record<QuoteBubbleAbsence,string>={
    "missing-quote":"قیمت معتبر بازار در دسترس نیست",
    "missing-benchmark":"قیمت مرجع لازم در دسترس نیست",
    "unknown-unit":"واحد یا عیار مرجع قابل تأیید نیست",
    "invalid-clock":"زمان معتبر منبع در دسترس نیست",
    expired:"دادهٔ مرجع بیش از حد قدیمی است",
    misaligned:"ورودی‌های هم‌زمان در دسترس نیست",
  };
  const metalCards=[
    {id:"IR_GOLD_18K",title:"طلای ۱۸ عیار",basis:"ارزش هر گرم از اونس طلا، دلار آزاد و خلوص ۷۵٪",missing:"ورودی‌های هم‌زمان در دسترس نیست",kind:"gold"},
    {id:"IR_COIN_EMAMI",title:"سکهٔ امامی",basis:"ارزش طلای خالص سکه بر پایهٔ طلای ۱۸ عیار",missing:"قیمت‌های هم‌زمان در دسترس نیست",kind:"coin"},
    {id:"IR_SILVER_999",title:"نقرهٔ ۹۹۹",basis:"ارزش هر گرم از اونس نقره، دلار آزاد و خلوص ۹۹٫۹٪",missing:"قیمت داخلی معتبرِ هر گرم نقرهٔ ۹۹۹ در دسترس نیست",kind:"silver"},
  ] as const;
  function delta(q:Quote) {
    const d=q.changePercent ?? q.change24h;
    const known=typeof d==="number" && Number.isFinite(d);
    return <span className={s.delta} data-tone={known ? d>0?"up":d<0?"down":"neutral" : "neutral"} aria-label={known ? `تغییر: ${signed(d,2)} درصد` : "تغییر نامعلوم"}>{known && d>0 ? <ArrowUpLeft size={14}/> : known && d<0 ? <ArrowDownRight size={14}/> : null}<bdi>{known ? signed(d,2)+"٪" : "—"}</bdi></span>;
  }
  return <section id="market" dir="rtl" className={s.board} aria-labelledby={master+"-heading"}>
    <header className={s.head}>
      <div><div className={s.kicker}><Activity size={16}/> میز بازار</div><h2 id={master+"-heading"}>نمای قیمت‌ها</h2><p>قیمت، جهت تغییر و روند دارایی‌های بازار</p></div>
      <div className={s.signals}>{preview && <span className={s.demo}>پیش‌نمایش طراحی</span>}
      <span className={s.status} role="status"><i aria-hidden/>{simulated?"تغییر نمونه · نه دادهٔ بازار":issue}</span>
      {preview && <button type="button" className={s.replay} onClick={demonstrate}><RefreshCw size={14}/>{simulated?"بازنشانی نمونه":"نمایش تغییر قیمت"}</button>}</div>
    </header>
    <div className={s.feature} data-testid="quote-feature">
      {featured.map((q,index)=>{
        const I=icons[q.id as keyof typeof icons] ?? CircleDollarSign, id=master+"-"+q.id;
        const points=trends.get(q.id)??(q.id==="bitcoin"?btcHistory:[]), m=motion[q.id];
        const historyDirection = points.length > 1 ? quoteDirection(points[0].price,points.at(-1)!.price) : null;
        const expanded=open===q.id;
        const min=points.length ? Math.min(...points.map(p=>p.price)):null, max=points.length ? Math.max(...points.map(p=>p.price)):null;
        return <Fragment key={q.id}><article className={s.card} data-expanded={expanded} data-asset={q.id}>
          <div className={s.cardHead}><span className={s.icon}><I size={21}/></span><div className={s.asset}><h3>{names[q.id]??q.faName}</h3><span>{unitNames[q.id]}</span></div>{delta(q)}</div>
          <div className={s.price}><RollingPrice value={q.price} quote={q} animate={!!m} delay={index*90}/><small>{q.unit==="usd"?"دلار":"تومان"}</small></div>
          <div className={s.meta}>{q.change == null || !Number.isFinite(q.change) ? <span>مقدار تغییر: —</span> : <span>مقدار تغییر: <bdi>{signed(q.change,2)}</bdi></span>}</div>
          {points.length > 1 ? <button className={s.chartButton} type="button" aria-expanded={expanded} aria-controls={id} onClick={()=>setOpen(expanded ? null:q.id)}>
            <Spark points={points} tone={historyDirection??"neutral"}/>
            <span className={s.chartCaption}>روند روزانه<ChevronDown size={15}/></span>
          </button> : <p className={s.unavailable}>روند روزانه در دسترس نیست</p>}
          {bubble(q.id)}
        </article>
          <div id={id} className={s.detail} hidden={!expanded}>
            <div><strong>{names[q.id]??q.faName} · روند روزانه</strong>{points.length>1 && <span> · {f(points.length)} نقطهٔ ثبت‌شده</span>}</div>
            <Spark points={points} large/>
            {min!=null && max!=null && <div className={s.range}><span>کمترین در نمودار <bdi>{fmt(min,q)}</bdi></span><span>بیشترین در نمودار <bdi>{fmt(max,q)}</bdi></span></div>}
          </div>
        </Fragment>;
      })}
    </div>
    <section className={s.explorer} aria-labelledby={master+"-directory"} data-compact={prefs.compact || undefined} data-trends={prefs.showTrend || undefined}>
      <div className={s.explorerHeader}>
        <div className={s.explorerIntro}>
          <span aria-hidden className={s.directoryMark} style={{backgroundImage:preview?'url("./mark.png")':'url("/brand/mark.png")'}}/>
          <h3 id={master+"-directory"}>همهٔ قیمت‌ها</h3>
        </div>
        <label className={s.explorerSearch}><Search size={16} aria-hidden/><input aria-label="جست‌وجوی دارایی" placeholder="نام یا نماد دارایی…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
        <div className={s.explorerGroups} aria-label="گروه دارایی‌ها">
          {groups.map(g=><button key={g.id} type="button" aria-pressed={g.id===active.id} onClick={()=>{setGroup(g.id);setPage(0);setQuery("");}}>{g.label}<span>{f(g.rows.length)}</span></button>)}
        </div>
          <div className={s.viewButtons}>
            <button type="button" className={s.viewButton} aria-pressed={prefs.favoritesOnly} onClick={()=>{setPrefs(old=>({...old,favoritesOnly:!old.favoritesOnly}));setPage(0);}}><Star size={15} aria-hidden/>نشان‌شده‌ها</button>
            <button type="button" className={s.viewButton} aria-expanded={showFilters} aria-controls={master+"-filters"} onClick={()=>setShowFilters(o=>!o)}><SlidersHorizontal size={15} aria-hidden/>فیلتر و نما{filtersActive && <i aria-label="فعال"/>}</button>
          </div>
      </div>
      <div className={s.explorerBody}>
        {(query||filtersActive||prefs.favoritesOnly) && <p className={s.filteredCount} aria-live="polite">{f(found.length)} نتیجه</p>}
        <div className={s.filterPanel} id={master+"-filters"} hidden={!showFilters}>
          <label>جهت تغییر<select value={view.direction} onChange={e=>changeView({direction:e.target.value as QuoteView["direction"]})}><option value="all">همه</option><option value="up">صعودی</option><option value="down">نزولی</option><option value="flat">بدون تغییر</option><option value="unknown">بدون دادهٔ تغییر</option></select></label>
          <label>مرتب‌سازی<select value={view.sort} onChange={e=>changeView({sort:e.target.value as QuoteView["sort"]})}><option value="default">ترتیب بازار</option><option value="changeHigh">بیشترین تغییر</option><option value="changeLow">کمترین تغییر</option><option value="name">نام نماد</option>{pFilter && <><option value="priceHigh">گران‌ترین</option><option value="priceLow">ارزان‌ترین</option></>}</select></label>
          {pFilter && <><label>حداقل قیمت · تومان<input inputMode="decimal" value={view.min} maxLength={30} placeholder="بدون حداقل" onChange={e=>changeView({min:e.target.value})}/></label><label>حداکثر قیمت · تومان<input inputMode="decimal" value={view.max} maxLength={30} placeholder="بدون حداکثر" onChange={e=>changeView({max:e.target.value})}/></label></>}
          <label className={s.compactToggle}><input type="checkbox" checked={prefs.compact} onChange={e=>setPrefs(old=>({...old,compact:e.target.checked}))}/>فقط نماد (بدون نام کامل)</label>
          <label className={s.compactToggle}><input type="checkbox" checked={prefs.showTrend} onChange={e=>setPrefs(old=>({...old,showTrend:e.target.checked}))}/>روند روزانه کنار قیمت</label>
          <label className={s.compactToggle}><input type="checkbox" checked={prefs.rollNumbers} onChange={e=>setPrefs(old=>({...old,rollNumbers:e.target.checked}))}/>حرکت رقم‌های قیمت</label>
          <button type="button" className={s.viewButton} onClick={()=>{changeView(DEFAULT_VIEW);setQuery("");setPrefs(old=>({...old,favoritesOnly:false}));}}>پاک‌کردن فیلترهای این بازار</button>
          <small>تنظیمات و دارایی‌های نشان‌شده در همین مرورگر ذخیره می‌شوند.</small>
        </div>
        {active.id==="gold" && <details className={s.metalLens}>
          <summary className={s.metalLead}>حباب فلزات <span>طلا، سکه و نقره</span></summary>
          <div className={s.metalGrid}>{metalCards.map(({id,title,basis,missing})=>{
            const b=feed?.quoteBubbles?.[id], reason=feed?.quoteBubbleAbsence?.[id];
            const unavailable=reason && !(id==="IR_SILVER_999" && reason==="missing-quote") ? bubbleAbsence[reason] : missing;
            return <article className={s.metalItem} data-metal={id} key={id}>
              <div className={s.metalTitle}><h5>{title}</h5></div>
              {b?<div className={s.metalValue} data-tone={b.amount>0?"up":b.amount<0?"down":"neutral"}><strong><bdi dir="ltr">{signed(b.percent,2)}٪</bdi></strong><span><bdi dir="ltr">{signed(b.amount)}</bdi> تومان</span></div>:<div className={s.metalMissing}>{unavailable}</div>}
              <div className={s.metalBasis}>{basis}</div>
              {b && Number.isFinite(b.fairValue) && <div className={s.metalBasis}>ارزش مبنا: <bdi>{f(b.fairValue)}</bdi> تومان</div>}
              {b?.quality==="stored" && <small className={s.metalStored}>بر پایهٔ دادهٔ ذخیره‌شده</small>}
            </article>;
          })}</div>
        </details>}
        <div className={s.listLabels} aria-hidden="true"><span>دارایی</span><span>قیمت</span>{prefs.showTrend && <span>روند روزانه</span>}<span>تغییر</span><span/></div>
        <ul className={s.tiles}>
          {visibleRows.map(q=>{
            const title=active.id==="stocks"||active.id==="funds" ? q.id : names[q.id]??q.faName.replace(/[0-9]/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
            const m=motion[q.id];
            const points=(pFilter ? (tableHistory.key===historyKey?tableHistory.data[q.id]:undefined) : trends.get(q.id))??(q.id==="bitcoin"?btcHistory:[]);
            const tone=points.length>1 ? quoteDirection(points[0].price,points.at(-1)!.price)??"neutral" : "neutral";
            return <li key={q.id} className={s.tile} data-quote-id={q.id}>
              <span className={s.tileName} title={q.faName||title}>{title}{!prefs.compact&&(active.id==="stocks"||active.id==="funds")&&q.faName!==title&&<small>{q.faName}</small>}</span>
              <span className={s.tilePrice}><RollingPrice value={q.price} quote={q} animate={prefs.rollNumbers && !!m} delay={0}/><small>{q.unit==="usd"?"دلار":"تومان"}</small></span>
              {prefs.showTrend && <span className={s.rowTrend} data-history={points.length>1?"available":"missing"} title={points.length>1?(pFilter?"روند قیمت پایانی روزهای معاملاتی":"روند روزانهٔ قیمت"):undefined}>
                {points.length>1 ? <Spark points={points} tone={tone}/> : <span title="روند روزانه در دسترس نیست" aria-label="روند روزانه در دسترس نیست">—</span>}
              </span>}
              <span className={s.lineDelta}>{delta(q)}</span>
              <button type="button" className={s.pin} aria-label={"نشان کردن "+title} aria-pressed={prefs.pins.includes(quotePinKey(active.id,q.id))} onClick={()=>togglePin(q.id)}><Star size={14} aria-hidden/></button>
            </li>;
          })}
          {!found.length && <li className={s.tileEmpty}>{invalid?"حداقل و حداکثر قیمت را بررسی کنید.":query?"دارایی مطابق جست‌وجو پیدا نشد.":status==="loading"?"در حال دریافت…":prefs.favoritesOnly?"در این بازار داراییِ نشان‌شده‌ای مطابق فیلتر نیست.":filtersActive?"دارایی مطابق فیلتر پیدا نشد.":"قیمتی در این گروه در دسترس نیست."}</li>}
        </ul>
        {lastPage>0 && <div className={s.explorerPages}><span>{f(shownPage*PAGE+1)} تا {f(Math.min((shownPage+1)*PAGE,found.length))} از {f(found.length)}</span><button type="button" aria-label="صفحهٔ قبل" disabled={!shownPage} onClick={()=>setPage(shownPage-1)}><ChevronRight size={18}/></button><button type="button" aria-label="صفحهٔ بعد" disabled={shownPage===lastPage} onClick={()=>setPage(shownPage+1)}><ChevronLeft size={18}/></button></div>}
      </div>
    </section>
  </section>;
}
