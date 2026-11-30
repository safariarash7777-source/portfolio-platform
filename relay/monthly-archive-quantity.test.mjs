import assert from 'node:assert/strict';
import {test} from 'node:test';
import {foladQuantityFixture,loadOfflineCodal} from './fixtures/codal-offline.mjs';

test('archive quantity revision requires the original amount, period and captured workbook',async()=>{
 const fixture=foladQuantityFixture();
 const a={l18:'فولاد',link:'https://codal.ir/Reports/quantity-reader-offline-test',link_excel:fixture.origin.sourceId,date_title:'1405/06/31',title:'گزارش فعالیت ماهانه دوره ۱ ماهه',date_publish:'1405/07/01'};
 const {parser}=loadOfflineCodal({environment:{},fetchFixture:async url=>{
   assert.equal(url,a.link_excel);
   const response=new Response(fixture.bytes);
   Object.defineProperty(response,'url',{value:a.link_excel});
   return response;
 }});
 const data=await parser.downloadAndParse(a,'ن-۳۰');
 const old=parser.buildParsedReportRow(a,'ن-۳۰',data);
 const prior={id:1,symbol:a.l18,url:old.source_url,period:data.period_end,amount:data.period_total_amount,cumulative:data.fy_cumulative_amount};
 const revised=parser.buildParsedReportRow(a,'ن-۳۰',data,prior);
 assert.equal(revised.source_url,a.link+'#pv4');
 assert.equal(revised.raw.quantity_capture.source_url,revised.source_url);
 assert.equal(revised.raw.quantity_capture.html_sha256,old.raw.quantity_capture.html_sha256);
 assert.equal(old.raw.quantity_capture.parser_version,2);
 for(const change of [{period:'1400-01-31'},{amount:-123},{symbol:'other'},{url:a.link},{cumulative:-123}])
   assert.throws(()=>parser.buildParsedReportRow(a,'ن-۳۰',data,{...prior,...change}));
 assert.throws(()=>parser.buildParsedReportRow(a,'ن-۳۰',structuredClone(data),prior));
});
