// One JSON envelope per subprocess. No database or scheduler capabilities.
import {classifyAnnouncement, metaFromAnnouncement, jalaliTextToIso, jalaliYmdToGregorian,
  faToEn, downloadAndParse, buildParsedReportRow, readIndustrialMonthlyDecision,
  isIndustrialMonthlyWorkbook, parseHtmlTables} from '../../../relay/codal.mjs';
import {loadDecisionStatement} from '../../../relay/codal-statement-source.mjs';
import {ensure, documentUrl, receiver, hash} from './receiver.mjs';

const requests=[];
const live=process.argv.length===3 && process.argv[2]==='--receive';
const positive=n=>Number.isSafeInteger(n) && n>0;
const present=s=>typeof s==='string' && s.trim().length>0 && s.length<=4096;
const monthly='ن-۳۰';
const million='میلیون ریال';

async function input() {
  const chunks=[];
  let size=0;
  for await (const chunk of process.stdin) {
    size+=chunk.length;
    ensure(size<=32*1024*1024,'input_bound');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function dateOk(value) {
  if (!value) return false;
  const [y,m,d]=value.split('-').map(Number);
  if (!(m>=1 && m<=12 && d>=1 && d<=(m<=6?31:30))) return false;
  return m!==12 || d!==30 || jalaliYmdToGregorian(y,m,d)!==jalaliYmdToGregorian(y+1,1,1);
}

function validate(a) {
  const repair=a?.id<0;
  ensure((a?.id==null ? positive(a?.tracking) : positive(a.id) ||
    (repair && a.id===-a.prior_report_id && positive(a.prior_report_id)))
    && (a.tracking==null || positive(a.tracking)) && repair===Object.hasOwn(a,'repair_period')
    && [a.l18,a.l30,a.code,a.title,a.link,a.date_publish].every(present),'filing_identity');
  const kind=classifyAnnouncement(a);
  ensure(kind && (!repair || kind===monthly),'unsupported_kind','unsupported');
  const meta=metaFromAnnouncement(a,kind);
  const pub=jalaliTextToIso(a.date_publish);
  ensure(/^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/.test(faToEn(a.date_publish)) &&
    dateOk(pub) && dateOk(meta.period_end) && pub>=meta.period_end &&
    jalaliTextToIso(a.title)===meta.period_end &&
    (kind===monthly?meta.period_months===1:[3,6,9,12].includes(meta.period_months)), 'period_mismatch');
  ensure(a.time_publish==null || (present(a.time_publish) && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(faToEn(a.time_publish))), 'publication_time');
  const {u,serial}=documentUrl(a.link);
  ensure(u.pathname==='/Reports/Decision.aspx' && !u.searchParams.has('sheetId')
    && (kind===monthly ? u.searchParams.get('let')==='58' : u.searchParams.get('let')!=='58'), 'source_identity');
  if (a.link_excel) ensure(documentUrl(a.link_excel,serial).u.hostname==='excel.codal.ir', 'source_identity');
  if (a.link_pdf) {
    const pdf=new URL(a.link_pdf);
    ensure(pdf.protocol==='https:' && ['codal.ir','www.codal.ir'].includes(pdf.host) &&
      !pdf.username && !pdf.password && !pdf.hash && pdf.pathname==='/DownloadFile.aspx'
      && decodeURIComponent(/[?&]hs=([^&]+)/.exec(pdf.search)?.[1]??'')===serial, 'pdf_identity');
  }
  if (repair) ensure([2,3].some(v=>a.prior_url===a.link+'#pv'+v) &&
    a.repair_period===meta.period_end && Number.isSafeInteger(a.repair_amount), 'repair_identity');
  return {kind,meta,serial,repair};
}

// The legacy normalizer can derive an amount from partial product rows. Require
// the actual publisher total and cumulative columns before admitting a workbook.
function workbookTotals(html,data) {
  const tables=parseHtmlTables(html);
  const totals=[];
  const number=cell=>{
    const v=faToEn(String(cell??'')).trim().replaceAll(',','').replaceAll('٬','');
    return /^-?\d+$/.test(v)?Number(v):null;
  };
  for (const t of tables) {
    const i=t.findIndex(row=>row[0]?.trim()==='نام محصول');
    if (i<1) continue;
    const compact=t[i].length===14;
    const [month,fy]=compact?[5,9]:[16,20];
    const group=t[i-1].find(c=>/دوره\s*یک\s*ماهه/.test(c));
    if (jalaliTextToIso(group)!==data.period_end) continue;
    for (const row of t.slice(i+1)) {
      if (/^جمع(?:کل)?$/.test(row[0]?.replace(/\s/g,''))) totals.push([number(row[month]),number(row[fy])]);
    }
  }
  ensure(totals.length===1 && totals[0][0]===data.period_total_amount &&
    totals[0][1]===data.fy_cumulative_amount,'workbook_total_mismatch');
}

function checkData({a,kind,meta,data,excel}) {
  ensure(data.symbol===a.l18 && data.report_kind===kind && data.period_end===meta.period_end &&
    (data.period_months??(data.monthly_measure?1:null))===meta.period_months,'parsed_identity');
  const trace=data.monthly_source?.tracing_no ?? data.statement_provenance?.tracingNo;
  ensure(trace==null || a.tracking==null || trace===a.tracking,'tracking_mismatch');
  const captured=(url,sha)=>requests.some(r=>r.status===200 && r.urlSha256===hash(url) && r.sha256===sha);
  if (data.monthly_source) ensure(captured(data.monthly_source.url,data.monthly_source.sha256),'monthly_evidence');
  else if (data.statement_provenance) {
    for (const proof of [data.statement_provenance.income,data.statement_provenance.equity]) {
      ensure(captured(proof.url,proof.sha256),'statement_evidence');
    }
  } else ensure(excel && captured(a.link_excel,hash(excel)),'workbook_evidence');
  if (data.quantity_source) ensure(captured(a.link_excel,data.quantity_source.htmlSha256),'quantity_evidence');
  ensure(data.unit===million,'unit_unverified');
  if (kind===monthly) {
    ensure(['header_only','header+arithmetic'].includes(data.unit_basis) && data.unit_header===million,'unit_unverified');
    ensure(Number.isSafeInteger(data.period_total_amount) && Number.isSafeInteger(data.fy_cumulative_amount),'amount_unverified');
    if (data.products.length) {
      ensure(data.products.every(p=>Number.isSafeInteger(p.sales_amount)) &&
        data.products.reduce((s,p)=>s+BigInt(p.sales_amount),0n)===BigInt(data.period_total_amount),'product_total_mismatch');
    }
    if (!data.monthly_source && (!data.monthly_measure || data.sales_zero_reported)) workbookTotals(excel.toString('utf8'),data);
    if (data.period_total_amount===0 && !data.monthly_measure) ensure(data.sales_zero_reported===true,'unconfirmed_zero');
  } else {
    ensure(positive(data.capital) && [data.standalone?.revenue,data.standalone?.net_profit].every(Number.isSafeInteger),
      'statement_values_missing');
  }
  return trace??null;
}

async function run(payload) {
  const {announcement:a,documents,decision=false,holdUntil=0}=payload;
  ensure(process.argv.length===2 || live,'invalid_mode');
  ensure(Number.isSafeInteger(holdUntil) && holdUntil>=0,'invalid_hold');
  ensure(holdUntil<=Date.now(),'publisher_hold','hold',holdUntil);
  ensure(typeof decision==='boolean' && (live ? documents===undefined :
    Array.isArray(documents) && documents.length>0 && documents.length<=8),'invalid_documents');
  const {kind,meta,serial,repair}=validate(a);
  const quantityRepair=repair && a.prior_unit===million;
  const useDecision=decision || (repair && !quantityRepair);
  ensure(!quantityRepair || !decision,'repair_mode');
  const receive=receiver({serial,documents,fetchLive:live?globalThis.fetch:null,requests});
  let excel;
  globalThis.fetch=async (url,init)=>{
    const response=await receive(url,init);
    if (url===a.link_excel && response.ok) excel=Buffer.from(await response.clone().arrayBuffer());
    return response;
  };
  let data,reason;
  if (kind===monthly && useDecision) {
    ensure(isIndustrialMonthlyWorkbook(a),'unsupported_layout','unsupported');
    data=await readIndustrialMonthlyDecision(a);
  } else if (kind!==monthly && (decision || !a.link_excel)) {
    ({data,reason}=await loadDecisionStatement(a,meta));
  } else {
    ensure(a.link_excel || isIndustrialMonthlyWorkbook(a) || ['8','9'].includes(new URL(a.link).searchParams.get('rt')),
      'unsupported_layout','unsupported');
    data=await downloadAndParse(a,kind,()=>{},event=>{reason=event.reason;});
  }
  ensure(live || requests.length===documents.length,'replay_unused_documents');
  ensure(data, reason??'official_layout_unconfirmed',reason==='unsupported_layout'?'unsupported':'review');
  const tracking=checkData({a,kind,meta,data,excel});
  if (repair) ensure(data.period_total_amount===a.repair_amount && data.period_end===a.repair_period &&
    (a.repair_cumulative==null || data.fy_cumulative_amount===a.repair_cumulative)
    && (quantityRepair?data.quantity_source?.htmlSha256:data.monthly_source?.sha256), 'repair_mismatch');
  const prior=quantityRepair?{id:a.prior_report_id,symbol:a.l18,url:a.prior_url,
    period:a.repair_period,amount:a.repair_amount,cumulative:a.repair_cumulative}:null;
  const row=buildParsedReportRow(a,kind,data,prior);
  ensure(row.period_end && [2,3,4].includes(row.raw.parser_version) &&
    row.source_url===a.link+'#pv'+row.raw.parser_version,'row_identity');
  return {status:'validated',reason:null,holdUntil:0,tracking,
    correction:/اصلاحیه/.test(a.title),row};
}

let result;
try {
  result=await run(await input());
} catch(error) {
  result=error.failure??{status:'review',reason:error instanceof SyntaxError?'invalid_json':
    error.code==='ERR_INVALID_URL'?'source_identity':'parser_exception',holdUntil:0};
}
process.stdout.write(JSON.stringify({...result,mode:live?'receive':'offline',requests})+'\n');
