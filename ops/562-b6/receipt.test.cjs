const test=require('node:test')
const assert=require('node:assert/strict')
const {receipt,yearOverYear}=require('./receipt.cjs')
const selector={issuerKey:x=>x,titleDate:x=>x,documentRef:url=>url==='source'?{serial:'doc'}:null}
function fixture(period='1405-08',amount=240) {
 const stamp='2026-12-16T08:03:00.254215Z',unit='میلیون ریال'
 return {issuerId:'test:1',symbol:'test',period,asOf:stamp,
  docs:[{id:2,symbol:'test',title:period+'-30',amount,unit,captured_at:stamp,source_url:'source'}],
  point:{period,reportId:2,amount,unit,sourceUrl:'source',capturedAt:stamp,amendment:true}}
}
const read=opts=>receipt(opts,selector)
test('reject altered amount, unit, company, period, version and document',()=>{
 for(const patch of [{amount:0},{unit:'ریال'},{reportId:1},{sourceUrl:'other'},{period:'1404-08'}]){
  const data=fixture();Object.assign(data.point,patch);assert.throws(()=>read(data))
 }
 assert.throws(()=>read({...fixture(),symbol:'other'}))
})
test('receipt time is precise, explicit and reproducible',()=>{
 for(const asOf of ['2026-12-16','2026-02-31T12:05:00Z','2026-12-16T08:03:00.254214Z'])assert.throws(()=>read({...fixture(),asOf}))
 const a=read(fixture());assert.equal(a.history[0].publicationTime,null)
 assert.equal(a.receiptHash,read(fixture()).receiptHash)
 assert.equal(a.amendment,true)
})
test('missing and genuine zero base remain distinct',()=>{
 const a=read(fixture()),b=read(fixture('1404-08',0))
 assert.equal(b.value,0);assert.equal(yearOverYear(a,b).reason,'zero base')
 const absent=read({...fixture(),point:null,reason:'ambiguous'})
 assert.equal(absent.value,null);assert.equal(yearOverYear(absent,b).value,null)
})
test('growth ties both immutable inputs and requires the same period',()=>{
 const a=read(fixture()),b=read(fixture('1404-08',200))
 assert.equal(yearOverYear(a,b).value,20)
 assert.equal(yearOverYear(a,read(fixture('1404-07'))).value,null)
 assert.throws(()=>yearOverYear({...a,value:2},b))
})
