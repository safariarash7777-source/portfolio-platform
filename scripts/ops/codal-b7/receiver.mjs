// Receiver for one isolated process per filing. No credentials, filesystem, or DB.
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {isCodalChallengeHtml} from '../../../relay/codal-source-access.mjs';
import {rateLimitUntil} from '../codal-worker-pacing.mjs';

export const hash = data => createHash('sha256').update(data).digest('hex');
const maxBytes = 8 * 1024 * 1024;
const sixHours = 6 * 3600000;
const allowedPaths = ['/Reports/Decision.aspx','/Reports/MonthlyActivity.aspx','/Reports/InterimStatement.aspx'];
const redirects = [301,302,307,308];

export function ensure(condition, reason, status='review', holdUntil=0) {
  if (!condition) throw Object.assign(new Error(reason), {failure:{reason,status,holdUntil}});
}

// Match serials literally after percent-decoding. "+" is not a space here.
export function documentUrl(value, expected) {
  ensure(typeof value==='string' && value.length<=4096 && !/[\s\\#]/.test(value), 'source_identity');
  const u = new URL(value);
  ensure(u.protocol==='https:' && !u.port && !u.username && !u.password, 'source_identity');
  let serial;
  if (u.hostname==='excel.codal.ir') {
    const m=/^\/service\/Excel\/GetAll\/([^/]+)\/0$/.exec(u.pathname);
    ensure(m && !u.search, 'source_identity');
    serial=decodeURIComponent(m[1]);
  } else {
    ensure(['codal.ir','www.codal.ir'].includes(u.hostname) && allowedPaths.includes(u.pathname), 'source_identity');
    const keys=[...u.searchParams.keys()];
    ensure(keys.every(k=>['LetterSerial','rt','let','ct','ft','sheetId'].includes(k))
      && new Set(keys).size===keys.length, 'source_identity');
    serial=decodeURIComponent(/[?&]LetterSerial=([^&]+)/.exec(u.search)?.[1]??'');
  }
  ensure(/^[a-zA-Z0-9+/_=-]{1,512}$/.test(serial) && (!expected || expected===serial), 'source_identity');
  return {u,serial};
}

function transportFailure(error) {
  const code=error?.cause?.code ?? error?.code ?? '';
  if (['ENOTFOUND','EAI_AGAIN'].includes(code)) return 'dns_failure';
  if (/TLS|CERT|SSL|VERIFY_LEAF/.test(code)) return 'tls_failure';
  if (/TIMEOUT|ETIMEDOUT/.test(code) || ['AbortError','TimeoutError'].includes(error?.name)) return 'timeout';
  return 'transport_failure';
}

async function boundedBody(response) {
  const chunks=[];
  let size=0;
  ensure(response.body, 'document_incomplete','retry');
  for await (const chunk of response.body) {
    size+=chunk.byteLength;
    ensure(size<=maxBytes, 'document_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function replay(doc,url,method,body) {
  ensure(doc?.url===url && (doc.method??'GET')===method, 'replay_request_mismatch');
  if (method==='POST') ensure(doc.requestSha256===hash(body), 'replay_form_mismatch');
  ensure(Number.isInteger(doc.status) && doc.status>=200 && doc.status<=599,'replay_status');
  const headers=new Headers();
  for (const [k,v] of [['location',doc.location],['retry-after',doc.retryAfter],['content-type',doc.contentType]]) {
    if (v!=null) headers.set(k,v);
  }
  let bytes=null;
  if (doc.status===200) {
    ensure(typeof doc.bodyBase64==='string', 'replay_bytes_missing');
    bytes=Buffer.from(doc.bodyBase64,'base64');
    ensure(bytes.length<=maxBytes && bytes.toString('base64')===doc.bodyBase64, 'replay_base64');
    ensure(hash(bytes)===doc.sha256, 'source_hash_mismatch');
  }
  return new Response(bytes,{status:doc.status,headers});
}

function inspect(bytes,excel) {
  const html=bytes.toString('utf8');
  if (isCodalChallengeHtml(html) || /captcha(?:Code|Image)|ت[اأ]یید کاربر|cf-chl-/i.test(html)) {
    ensure(false,'publisher_challenge','hold',Date.now()+sixHours);
  }
  ensure(!/<input\b[^>]*type\s*=\s*['"]?password\b|<title[^>]*>\s*(?:ورود|login)/i.test(html),
    'publisher_login','hold',Date.now()+sixHours);
  ensure(!/<title[^>]*>\s*(?:error|خطا|service unavailable|access denied|[45]\d\d)/i.test(html),'publisher_error_page','retry');
  ensure(bytes.length>0, 'document_incomplete','retry');
  ensure(/<html\b|<table\b/i.test(html), 'unsupported_format','unsupported');
  ensure((/<html\b/i.test(html) ? /<\/html>\s*$/i : /<\/table>\s*$/i).test(html)
    && !html.includes('\uFFFD'), 'document_incomplete','retry');
  ensure(excel ? /<table\b/i.test(html) : /<form\b/i.test(html), 'unrelated_html','unsupported');
}

// The active relay parser controls sheet selection. Only its bounded read-only
// legacy form is eligible for POST. A single failure stops all network activity,
// including fallback paths or internal retries below the outer durable queue.
export function receiver({serial,documents,fetchLive,requests}) {
  let failure=null, next=0;
  return async (url,init={}) => {
    if (failure) throw failure;
    const method=init.method??'GET';
    const {u}=documentUrl(url,serial);
    const excel=u.hostname==='excel.codal.ir';
    ensure(method==='GET' || (method==='POST' && u.pathname==='/Reports/InterimStatement.aspx'
      && typeof init.body==='string' && Buffer.byteLength(init.body)<=524288
      && new URLSearchParams(init.body).has('ctl00$ddlTable')), 'request_method');
    ensure(requests.length<8, 'request_bound');
    const event={host:u.hostname,path:excel?'/service/Excel/GetAll':u.pathname,
      urlSha256:hash(url),method,status:null,startedAt:Date.now()};
    requests.push(event);
    try {
      if (fetchLive && next>Date.now()) await wait(next-Date.now());
      next=Date.now()+2200;
      const response=fetchLive ? await fetchLive(url,{
        method,body:init.body,redirect:'manual',credentials:'omit',
        headers:method==='POST'?{'content-type':'application/x-www-form-urlencoded'}:{Accept:'*/*'},
        signal:init.signal??AbortSignal.timeout(30000)
      }) : replay(documents[requests.length-1],url,method,init.body);
      const status=event.status=response.status;
      if (status!==200) {
        await response.body?.cancel().catch(()=>{});
        const retryAfter=response.headers.get('retry-after');
        const reason='publisher_http_'+status;
        if (status===429 || status===403 || status===401 || (status===503 && retryAfter)) {
          ensure(false,reason,'hold',Math.max(Date.now()+sixHours, rateLimitUntil(retryAfter)));
        }
        if (redirects.includes(status)) {
          const location=response.headers.get('location');
          ensure(location && init.redirect==='manual' && !excel && method==='GET','redirect_unsupported');
          const target=new URL(location,url).href;
          documentUrl(target,serial);
          event.redirectUrlSha256=hash(target);
          return new Response(null,{status,headers:{location:target}});
        }
        ensure(false,reason,status>=500 || [204,206,408].includes(status)?'retry':'review');
      }
      const bytes=await boundedBody(response);
      event.bytes=bytes.length;
      event.sha256=hash(bytes);
      const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      event.contentType=/^[\w.-]+\/[\w.+-]+$/.test(type??'')?type:null;
      inspect(bytes,excel);
      const out=new Response(bytes,{status});
      Object.defineProperty(out,'url',{value:url});
      return out;
    } catch (error) {
      failure=error.failure ? error : Object.assign(new Error('transport'),{
        failure:{reason:transportFailure(error),status:'retry',holdUntil:0}
      });
      // Existing relay abort signal prevents further Excel retries. The result
      // is classified from failure, never inferred from this internal code.
      failure.code=failure.failure.status==='hold'?'codal_source_challenge':'codal_document_transport';
      throw failure;
    } finally { event.elapsedMs=Date.now()-event.startedAt; }
  };
}
