// Public archived documents. Dates/IDs on the two feed mocks are synthetic;
// the assertions concern document data, not publication time or database state.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {receiver} from './receiver.mjs';

const read=file=>readFileSync(new URL('../../../relay/fixtures/'+file,import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const engine=fileURLToPath(new URL('./engine.mjs',import.meta.url));
function parse(payload) {
  const proc=spawnSync(process.execPath,[engine],{
    input:JSON.stringify(payload),encoding:'utf8',timeout:24000,maxBuffer:4*1024*1024,
    env:{SystemRoot:process.env.SystemRoot,LANG:'C.UTF-8'}
  });
  assert.equal(proc.status,0,proc.stderr);
  const out=JSON.parse(proc.stdout);
  assert.equal(out.mode,'offline');
  if (out.status!=='validated') assert.equal('row' in out,false);
  return out;
}
const body=(url,bytes)=>({url,status:200,bodyBase64:Buffer.from(bytes).toString('base64'),sha256:sha(bytes)});
const folad=read('folad-n30-primary.html');
const serial='UF9BctCE5jV6HYNuyA8yYA%3d%3d';
const a={id:1,l18:'فولاد',l30:'فولاد مبارکه اصفهان',date_publish:'1405/07/05',code:'ن-۳۰',
  title:'گزارش فعالیت ماهانه دوره ۱ ماهه منتهی به ۱۴۰۵/۰۶/۳۱',
  link:'https://codal.ir/Reports/Decision.aspx?LetterSerial='+serial+'&rt=0&let=58&ct=0&ft=-1',
  link_excel:'https://excel.codal.ir/service/Excel/GetAll/'+serial+'/0'};
const monthly=(doc,announcement=a)=>parse({announcement,documents:[doc]});
const excel=body(a.link_excel,folad);
const s={id:2,l18:a.l18,l30:a.l30,tracking:1612323,date_publish:'1405/07/30',code:'ن-۱۰',
  title:'صورت‌های مالی 6 ماهه منتهی به 1405/06/31 (حسابرسی نشده)',
  link:'https://codal.ir/Reports/Decision.aspx?LetterSerial=qV4MKXMUUbQQQaQQQ9cOOObOOO8qmo3wRg%3d%3d&rt=0&let=6&ct=0&ft=-1'};
// Git text conversion may remove CRLF. Reconstitute the pinned original bytes before hashing.
const source=file=>read(file).toString().replace(/\r?\n/g,'\r\n');
const income=body(s.link,source('n10-decision/industrial-income.html'));
const equity=body(s.link.replaceAll('%3d','%3D')+'&sheetId=1060',source('n10-decision/industrial-equity.html'));

test('archived monthly HTML workbook, corrected title, two financial totals and same-byte quantity evidence',()=>{
  assert.equal(excel.sha256,'11c089fae22de79e4986b37677e3ce2af3f594642cff0f546b2bc0feb84c2a62');
  const r=monthly({...excel,contentType:'application/vnd.ms-excel'},{...a,title:a.title+' (اصلاحیه)'});
  assert.equal(r.status,'validated',r.reason);
  assert.equal(r.correction,true);
  assert.equal(r.row.data.products.length,10);
  assert.equal(r.row.data.period_total_amount,639418160);
  assert.equal(r.row.data.fy_cumulative_amount,2509422184);
  assert.equal(r.row.data.unit,'میلیون ریال');
  assert.equal(r.row.raw.quantity_capture.html_sha256,excel.sha256);
  assert.equal(r.row.source_url,a.link+'#pv2');
  const repair={...a,id:-1,prior_report_id:1,prior_unit:'میلیون ریال',prior_url:r.row.source_url,
    repair_period:'1405-06-31',repair_amount:639418160,repair_cumulative:2509422184};
  assert.equal(monthly(excel,repair).row.source_url,a.link+'#pv4');
  assert.equal(monthly(excel,{...repair,repair_amount:0}).reason,'repair_mismatch');
});

test('public 1612323 six-month statement binds both sheets, refuses wrong quarter and trace',()=>{
  assert.equal(income.sha256,'1a4904c496c09cf091c12ea14f40cc58c0777726d02761dd450487c0e857b1a2');
  assert.equal(equity.sha256,'a63edd373eadfeaa5de06bec49d97af38100f2653d6df0538a470aaab4424702');
  const documents=[income,equity];
  const r=parse({announcement:s,documents});
  assert.equal(r.status,'validated',JSON.stringify(r));
  assert.equal(r.row.data.standalone.revenue,2509422184);
  assert.equal(r.row.data.standalone.net_profit,591629286);
  assert.equal(r.row.data.capital,1935000000);
  assert.equal(r.row.data.standalone.eps_rial,undefined);
  assert.equal(parse({announcement:{...s,title:s.title.replace('6 ماهه','3 ماهه')},documents:[income]}).status,'review');
  assert.equal(parse({announcement:{...s,tracking:1612324},documents}).reason,'tracking_mismatch');
});

test('replay rejects inconsistent bytes, truncated documents, unrelated content and changed units',()=>{
  assert.equal(monthly({...excel,sha256:'0'.repeat(64)}).reason,'source_hash_mismatch');
  assert.equal(monthly(body(a.link_excel,folad.subarray(0,1000))).reason,'document_incomplete');
  assert.equal(monthly(body(a.link_excel,'<html><body>hello</body></html>')).reason,'unrelated_html');
  assert.equal(monthly(body(a.link_excel,folad.toString().replaceAll('میلیون ریال','هزار ریال'))).status,'review');
  assert.equal(monthly(body(a.link_excel,folad.toString().replace('۶۳۹,۴۱۸,۱۶۰','۶۳۹,۴۱۸,۱۶۱'))).reason,'product_total_mismatch');
  assert.equal(monthly(excel,{...a,link_excel:a.link_excel.replace(serial,'wrong')}).reason,'source_identity');
  assert.equal(monthly(excel,{...a,date_publish:'1405/06/20'}).reason,'period_mismatch');
  assert.equal(parse({announcement:a}).reason,'invalid_documents');
});

test('persistable holds, server errors and redirect rejection never produce rows',()=>{
  const until=Date.now()+60000;
  const held=parse({announcement:a,holdUntil:until});
  assert.equal(held.holdUntil,until);
  assert.equal(held.requests.length,0);
  for (const status of [403,429,500,503,404]) {
    const r=monthly({url:a.link_excel,status,retryAfter:status===429?'86400':undefined});
    assert.equal(r.reason,'publisher_http_'+status);
    assert.equal(r.requests.length,1);
    assert.equal(r.status,status===404?'review':status>=500?'retry':'hold');
    if (status===429) assert.ok(r.holdUntil>=until+86000000);
  }
  for (const text of ['<title>تأیید کاربر</title>','<input type="password">']) {
    assert.equal(monthly(body(a.link_excel,text)).status,'hold');
  }
  const r=parse({announcement:s,documents:[{url:s.link,status:302,location:'https://invalid.example/'}]});
  assert.equal(r.status,'review');
  assert.equal(r.requests.length,1);
});

test('simulated transport failures latch closed for subsequent parser fallback attempts',async ()=>{
  for (const [code,reason] of [['EAI_AGAIN','dns_failure'],['CERT_HAS_EXPIRED','tls_failure'],
    ['ECONNRESET','transport_failure'],['ETIMEDOUT','timeout']]) {
    let calls=0;
    const fetchImpl=receiver({serial:decodeURIComponent(serial),requests:[],fetchLive:async()=>{
      calls++;
      throw Object.assign(new Error(),{cause:{code}});
    }});
    for (let i=0;i<2;i++) await assert.rejects(fetchImpl(a.link_excel),e=>e.failure?.reason===reason);
    assert.equal(calls,1);
  }
});
