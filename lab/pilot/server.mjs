import {registerHooks} from 'node:module'

// Node 24 adapter for the extensionless import used by the Next ledger.
const input = new URL('../../lib/portfolio/financialInput.ts', import.meta.url)
const hook = registerHooks({resolve(spec,ctx,next) {
  return next(ctx.parentURL===input.href && spec==='../format' ? '../format.ts' : spec,ctx)
}})
const {moneyInput} = await import(input.href).finally(()=>hook.deregister())
import {DatabaseSync} from 'node:sqlite'
import {createServer} from 'node:https'
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import * as commerce from './commerce.mjs'
import * as care from './care.mjs'

// Adapted from the isolated durable-559 lab. No production transport or credentials.
const dir=realpathSync(process.env.PILOT_DATA)
const ip=process.env.PILOT_IP||'127.0.0.1', port=Number(process.env.PORT||32562)
if(!/^(127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3})$/.test(ip)||dir.startsWith(realpathSync(import.meta.dirname)))throw Error('Use private address and separate storage')
const host=ip+':'+port, origin='https://'+host
const key=()=>randomBytes(24).toString('base64url'),hash=x=>createHash('sha256').update(x).digest('hex')
const ids=['a','b','p','t','s','j','ch','admin']
const file=join(dir,'access.json')
if(!existsSync(file))writeFileSync(file,JSON.stringify(Object.fromEntries(ids.map(id=>[id,randomBytes(12).toString('base64url')])),null,2),{flag:'wx',mode:0o600})
const passwords=JSON.parse(readFileSync(file))
const sql=new DatabaseSync(join(dir,'pilot.sqlite'))
sql.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY,owner TEXT,expires INTEGER)')
const run=(q,...a)=>sql.prepare(q).run(...a),one=(q,...a)=>sql.prepare(q).get(...a)
function transaction(fn){
 sql.exec('BEGIN IMMEDIATE')
 try{
  const row=one('SELECT data FROM state WHERE id=1'),db=row?JSON.parse(row.data):{}
  if(!row){commerce.init(db,Date.now());care.init(db,Date.now())}
  const result=fn(db)
  const data=JSON.stringify(db)
  if(data!==row?.data)run('INSERT OR REPLACE INTO state VALUES(1,?)',data)
  sql.exec('COMMIT')
  return result
 }catch(e){sql.exec('ROLLBACK');throw e}
}
transaction(()=>{})
const files=new Map([['/',['index.html','text/html']],['/style.css',['style.css','text/css']],...['ui.mjs','care-ui.mjs'].map(x=>['/'+x,[x,'text/javascript']]),...['Vazirmatn-Variable','Pelak-Black','Pelak-Bold'].map(x=>['/fonts/'+x+'.woff2',['../../public/fonts/'+x+'.woff2','font/woff2']])])
files.set('/brand-tokens.css',['../../public/brand-tokens.css','text/css'])
files.set('/brand/mark.png',['../../public/brand/mark.png','image/png'])
const cookie='__Host-pilot',attempts=new Map()
createServer({key:readFileSync(join(dir,'key.pem')),cert:readFileSync(join(dir,'cert.pem'))},async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 res.setHeader('X-Robots-Tag','noindex, nofollow')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))}
 const fail=(status,error='دسترسی ندارید')=>send(status,{error})
 const setCookie=(value,ttl)=>res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+ttl)
 try{
  const post=req.method==='POST',remote=req.socket.remoteAddress
  if(!remote.startsWith(ip.slice(0,ip.lastIndexOf('.')+1))||req.headers.host!==host||(!post&&req.method!=='GET')||post&&(req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/json'))return fail(403)
  if(!post&&files.has(req.url)){
   const [name,type]=files.get(req.url),bytes=readFileSync(join(import.meta.dirname,name))
   res.writeHead(200,{'Content-Type':type});return res.end(bytes)
  }
  const lesson=!post&&['/session','/resources'].includes(req.url)
  if(!lesson&&req.url!=='/api')return fail(404)
  let raw='',body={}
  if(post){
   req.setEncoding('utf8')
   for await(const part of req){raw+=part;if(raw.length>32768)return fail(413)}
   try{body=JSON.parse(raw)}catch{return fail(400)}
   if(typeof body?.action!=='string')return fail(400)
  }
  const sid=hash((req.headers.cookie||'').split('; ').find(x=>x.startsWith(cookie+'='))?.split('=')[1]||'')
  const now=Date.now()
  let id=one('SELECT owner FROM sessions WHERE sid=? AND expires>?',sid,now)?.owner
  if(body.action==='logout'){
   run('DELETE FROM sessions WHERE sid=?',sid);setCookie('',0);return send(200,{id:null})
  }
  if(body.action==='login'){
   const recent=(attempts.get(remote)||[]).filter(t=>now-t<60000)
   if(recent.length>=12)return fail(429,'یک دقیقه دیگر تلاش کنید')
   if(!ids.includes(body.id)||typeof body.password!=='string'||!timingSafeEqual(Buffer.from(hash(body.password)),Buffer.from(hash(passwords[body.id])))){
    attempts.set(remote,[...recent,now]);return fail(401,'کد ورود معتبر نیست')
   }
   id=body.id
   const token=key()
   run('DELETE FROM sessions WHERE sid=? OR expires<=?',sid,now)
   run('INSERT INTO sessions VALUES(?,?,?)',hash(token),id,now+8*3600000)
   setCookie(token,8*3600)
  }
  if(lesson){
   const course=id&&transaction(db=>commerce.rights(db,id,now).course)
   if(!course)return fail(403,'برای این بخش به حق فعال دوره نیاز دارید')
   const live=req.url==='/session'
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
   return res.end(`<!doctype html><html lang="fa" dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1"><title>کارگاه آزمایشی</title><style>@font-face{font-family:v;src:url(/fonts/Vazirmatn-Variable.woff2)}body{font:18px/2 v;max-width:36rem;margin:10vh auto;padding:24px;color:#172554;background:#faf9f5}h1{font-size:26px}a{color:#1e3a8a}</style>آرش صفری · دورهٔ سه‌ماهه · نمونهٔ ساختگی<h1>${live?'جلسهٔ اول · سهم من از دارایی':'برگهٔ تمرین · مالکیت مشترک'}</h1><p>${live?'ارزش کل یک دارایی دو میلیون تومان است. اگر نیمی از آن متعلق به شما باشد، چه مبلغی در جمع دارایی‌های شخصی ثبت می‌شود؟':'ارزش کل، درصد مالکیت و تاریخ ارزیابی را جدا ثبت کنید. اگر قیمت امروز را نمی‌دانید، مقدار را نامشخص بگذارید.'}</p><details><summary>${live?'نمایش پاسخ':'نمونهٔ محاسبه'}</summary>۲٬۰۰۰٬۰۰۰ تومان × ۵۰٪ = ۱٬۰۰۰٬۰۰۰ تومان</details><p><a href="/">بازگشت به خدمات من</a></p></html>`)
  }
  if(!id)return post?fail(401,'دوباره وارد شوید'):send(200,{id:null})
  const result=transaction(db=>{
   if(post&&body.action!=='login'){
    const service=body.action.startsWith('care')?care:commerce
    service.act(db,id,body,now,moneyInput)
   }
   return {id,shop:commerce.view(db,id,now),care:care.view(db,id,now)}
  })
  send(200,result)
 }catch(e){
  if(e instanceof Error&&/[آ-ی]/.test(e.message))return fail(403,e.message)
  console.error(e.name,e.stack?.split('\n')[1]);fail(500,'بازیابی خدمات ناموفق بود. دوباره بررسی کنید.')
 }
}).listen(port,ip,()=>console.log(origin))
