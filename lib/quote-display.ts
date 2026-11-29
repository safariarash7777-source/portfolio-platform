import type { Quote, QuoteGroup } from "./quote-board";

const directions = ["all","up","down","flat","unknown"] as const;
const sorts = ["default","changeHigh","changeLow","priceHigh","priceLow","name"] as const;
type Direction = typeof directions[number];
type Sort = typeof sorts[number];
export type QuoteView = { direction: Direction; sort: Sort; min: string; max: string };
export type QuotePreferences = { views: Partial<Record<QuoteGroup, QuoteView>>; pins: string[]; compact: boolean; favoritesOnly: boolean; showTrend:boolean; rollNumbers:boolean };
export const DEFAULT_VIEW: QuoteView = {direction:"all",sort:"default",min:"",max:""};
export const DEFAULT_PREFS: QuotePreferences = {views:{},pins:[],compact:false,favoritesOnly:false,showTrend:true,rollNumbers:true};
export const PRICE_FILTER_GROUPS = new Set<QuoteGroup>(["stocks","funds"]);
const groups: QuoteGroup[] = ["stocks","funds","gold","currency","crypto"];
export function parseQuoteBound(value: string) {
  const digits=value.trim().replace(/[۰-۹٠-٩]/g,d=>String("۰۱۲۳۴۵۶۷۸۹".includes(d)?"۰۱۲۳۴۵۶۷۸۹".indexOf(d):"٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,٬\s]/g,"").replace(/٫/g,".");
  if (!digits) return null;
  if (!/^\d+(\.\d+)?$/.test(digits) || !Number.isFinite(Number(digits))) return NaN;
  return Number(digits);
}
export function decodeQuotePreferences(raw: string|null): QuotePreferences {
  if (!raw) return DEFAULT_PREFS;
  try {
    const x=JSON.parse(raw);
    if (!x || typeof x!=="object") return DEFAULT_PREFS;
    const views: QuotePreferences["views"]={};
    for(const key of groups) {
      const v=x.views?.[key];
      if(v && typeof v==="object")views[key]={
        direction:directions.includes(v.direction)?v.direction:"all",
        sort:sorts.includes(v.sort)?v.sort:"default",
        min:typeof v.min==="string"?v.min.slice(0,30):"",
        max:typeof v.max==="string"?v.max.slice(0,30):"",
      };
    }
    const pins=Array.isArray(x.pins)?Array.from(new Set<string>(x.pins.filter((v:unknown):v is string=>typeof v==="string"&&v.length<=120))).slice(0,300):[];
    return {views,pins,compact:x.compact===true,favoritesOnly:x.favoritesOnly===true,showTrend:x.showTrend!==false,rollNumbers:x.rollNumbers!==false};
  } catch {return DEFAULT_PREFS;}
}
export const quoteChange=(row: Quote)=>{const p=row.changePercent??row.change24h;return typeof p==="number"&&Number.isFinite(p)?p:null;};
export const quotePinKey=(group: QuoteGroup,id: string)=>group+":"+id;
const orderFa=new Intl.Collator("fa",{numeric:true});
export function filterQuoteDisplay(rows: Quote[], group: QuoteGroup, prefs: QuotePreferences) {
  const v=prefs.views[group]??DEFAULT_VIEW;
  const range=PRICE_FILTER_GROUPS.has(group);
  const min=range?parseQuoteBound(v.min):null,max=range?parseQuoteBound(v.max):null;
  const invalid=Number.isNaN(min)||Number.isNaN(max)||(min!==null&&max!==null&&min>max);
  const pins=new Set(prefs.pins);
  if(invalid)return {rows:[],invalid};
  const filtered=rows.filter(q=>{
    if(prefs.favoritesOnly&&!pins.has(quotePinKey(group,q.id)))return false;
    if(range && (min!==null||max!==null) && (q.unit!=="toman"||(min!==null&&q.price<min)||(max!==null&&q.price>max)))return false;
    const p=quoteChange(q);
    if(v.direction==="all")return true;
    if(v.direction==="unknown")return p===null;
    return p!==null&&(v.direction==="up"?p>0:v.direction==="down"?p<0:p===0);
  });
  const cmpChange=(a: Quote,b: Quote)=>{const x=quoteChange(a),y=quoteChange(b);return x===null?(y===null?0:1):y===null?-1:(v.sort==="changeHigh"?y-x:x-y);};
  if(v.sort==="changeHigh"||v.sort==="changeLow")filtered.sort(cmpChange);
  else if(v.sort==="name")filtered.sort((a,b)=>orderFa.compare(a.id,b.id));
  else if(range&&(v.sort==="priceHigh"||v.sort==="priceLow"))filtered.sort((a,b)=>v.sort==="priceHigh"?b.price-a.price:a.price-b.price);
  return {rows:filtered,invalid};
}
