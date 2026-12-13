import type {ShopView} from "@/lab/pilot/commerce.mjs";
const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"};
const esc=(x:string)=>x.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
function page(title:string,body:string){
 return new Response(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>body{font:17px/2 Tahoma;max-width:38rem;margin:6vh auto;padding:24px;color:#172554;background:#faf9f5}h1{font-size:25px}summary,a{color:#1e3a8a;cursor:pointer}article{padding:18px;border-radius:20px;background:white}</style>آرش صفری · آموزش آزمایشی<h1>${esc(title)}</h1><article>${body}</article><p><a href="/dashboard#services">بازگشت به خدمات من</a></p></html>`,{headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
}
export function content(url:URL,shop:ShopView,sessions:{id:string;title:string;status:string;description:string|null}[]){
 const deny=()=>new Response("دسترسی به این محتوا مجاز نیست",{status:403,headers});
 const grant=shop.grants.find(g=>g.id===url.searchParams.get("grant"));
 const index=url.searchParams.get("index"),kind=url.searchParams.get("kind");
 if(!grant||grant.expires<=Date.now()||!index||!/^\d{1,3}$/.test(index))return deny();
 if(kind==="webinar"){
  const w=sessions.find(s=>s.id===grant.webinarIds[Number(index)]&&["live","published","ended"].includes(s.status));
  if(!w)return deny();
  return page(w.title,`جلسهٔ تعاملی نمونه<p>${esc(w.description||"تمرین ارزش‌گذاری دارایی مشترک")}</p>دارایی دو میلیون تومانی با سهم پنجاه درصدی چه ارزشی برای عضو دارد؟<details><summary>نمایش پاسخ جلسه</summary>یک میلیون تومان. درصد مالکیت در ارزش کل ضرب می‌شود.</details>`);
 }
 const item=grant.resources[Number(index)];
 if(kind!=="resource"||!item)return deny();
 if(item.url==="/handout")return page(item.title,"جزوهٔ کارگاه مالکیت مشترک<p>ارزش سهم = ارزش کل × درصد مالکیت ÷ ۱۰۰</p>تاریخ ارزش‌گذاری و منبع را کنار مبلغ ثبت کنید. نبود قیمت به معنی صفر نیست.");
 const target=new URL(item.url,url);
 if((target.origin!==url.origin&&target.protocol!=="https:")||target.username||target.password)return deny();
 return new Response(null,{status:303,headers:{...headers,Location:target.href}});
}
