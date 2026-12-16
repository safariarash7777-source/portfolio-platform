'use strict'
// Input is a point already accepted by the application's monthly selector.
// Never choose another filing if the input is missing or its provenance conflicts.
const { createHash } = require('node:crypto')
function time(value) {
  const match = typeof value==='string' && /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/.exec(value)
  if (!match || !Number.isFinite(Date.parse(value)) || new Date(match[1]).toISOString().slice(0,10)!==match[1]) throw Error('unverified receipt time')
  // Keep the full database precision when two versions arrive in one millisecond.
  return BigInt(Date.parse(value))*1000000n + BigInt(((value.match(/\.(\d+)/)?.[1]||'')+'000000000').slice(3,9))
}
function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
function receipt({issuerId,symbol,period,asOf,point,reason,docs},selector) {
  const stop = time(asOf)
  if (!issuerId || !symbol || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw Error('unverified issuer or period')
  const ids = new Set()
  const history=docs.map(d=>{
    if (!Number.isSafeInteger(d.id) || d.id<=0 || ids.has(d.id) || selector.issuerKey(d.symbol)!==symbol || selector.titleDate(d.title)?.slice(0,7)!==period) throw Error('identity mismatch')
    ids.add(d.id)
    if (time(d.captured_at)>stop) throw Error('later observation in input')
    const ref=selector.documentRef(d.source_url)
    const source=ref?.serial ? 'codal:'+ref.serial : null
    return {source, version:d.id, previousVersion:d.previous_report_id??null, parser:d.parser??null, captured:d.captured_at,
      publicationDate:d.publicationDate??null, publicationTime:d.publicationTime??null, htmlHash:d.html_sha256??null, dataHash:d.datamd5??null}
  }).sort((a,b)=>a.version-b.version)
  const base={issuerId,symbol,period,asOf,history}
  if (!point) return {...base,quality:'excluded',value:null,reason:reason||'no verified observation'}
  const doc=history.find(v=>v.version===point.reportId)
  const raw=docs.find(d=>d.id===point.reportId)
  if (raw?.amount!==point.amount || raw?.unit!==point.unit || !doc?.source || doc.source!=='codal:'+selector.documentRef(point.sourceUrl)?.serial ||
     time(doc.captured)!==time(point.capturedAt) || point.period!==period || typeof point.amendment!=='boolean' ||
     !Number.isSafeInteger(point.amount) || point.amount<0 || !point.unit?.trim()) throw Error('unverified point')
  const data={...base,source:doc.source,version:doc.version,url:point.sourceUrl,amendment:point.amendment,
    value:point.amount,unit:point.unit,quality:'accepted-monthly',reason:null}
  return {...data,receiptHash:fingerprint(data)}
}
function yearOverYear(current,prior) {
  if (!current?.receiptHash || !prior?.receiptHash) return {value:null,reason:'incomplete'}
  for(const {receiptHash,...body} of [current,prior]) if (fingerprint(body)!==receiptHash) throw Error('altered receipt')
  if (current.issuerId!==prior.issuerId || current.asOf!==prior.asOf || current.unit!==prior.unit ||
      Number(current.period.slice(0,4))!==Number(prior.period.slice(0,4))+1 ||
      current.period.slice(5)!==prior.period.slice(5)) return {value:null,reason:'incompatible'}
  if (prior.value===0) return {value:null,reason:'zero base'}
  return {value:100*(current.value-prior.value)/prior.value, calculation:'100*(current-prior)/prior',
    inputs:[current.receiptHash,prior.receiptHash]}
}
module.exports={receipt,yearOverYear}
