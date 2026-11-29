import {test} from "node:test";
import assert from "node:assert/strict";
import {decodeQuotePreferences,DEFAULT_PREFS,filterQuoteDisplay,parseQuoteBound,quotePinKey} from "./quote-display";
import type { Quote } from "./quote-board";
const quotes:Quote[]=[
  {id:"الف",faName:"الف",price:100,unit:"toman",changePercent:1},
  {id:"ب",faName:"ب",price:300,unit:"toman",changePercent:-1},
  {id:"ج",faName:"ج",price:250,unit:"toman",changePercent:0},
  {id:"د",faName:"د",price:230,unit:"toman",changePercent:null},
  {id:"هـ",faName:"هـ",price:50,unit:"usd",changePercent:2},
];
const ids=(x:Quote[])=>x.map(q=>q.id);
test("input uses Persian or Arabic digits and never treats invalid as zero",()=>{
  assert.equal(parseQuoteBound(" ۱٬۰۰۰٫۵ "),1000.5);
  assert.equal(parseQuoteBound("١٬٢٣٠"),1230);
  assert.equal(parseQuoteBound(""),null);
  assert.ok(Number.isNaN(parseQuoteBound("۱الف")));
});
test("do not misclassify an unknown change as flat",()=>{
  assert.deepEqual(ids(filterQuoteDisplay(quotes,"stocks",decodeQuotePreferences('{"views":{"stocks":{"direction":"flat"}}}')).rows),["ج"]);
  assert.deepEqual(ids(filterQuoteDisplay(quotes,"stocks",decodeQuotePreferences('{"views":{"stocks":{"direction":"unknown"}}}')).rows),["د"]);
});
test("sort by change both ways, unknown last, without mutating the feed",()=>{
  for(const [sort,want] of [["changeHigh",["هـ","الف","ج","ب","د"]],["changeLow",["ب","ج","الف","هـ","د"]]] as const) {
    const p=decodeQuotePreferences(JSON.stringify({views:{stocks:{sort}}}));
    assert.deepEqual(ids(filterQuoteDisplay(quotes,"stocks",p).rows),want);
  }
  assert.deepEqual(ids(quotes),["الف","ب","ج","د","هـ"]);
});
test("price bounds only for toman share/fund listings, and impossible range is explicit",()=>{
  const v=decodeQuotePreferences('{"views":{"funds":{"min":"۱۰۰","max":"۲۵۰"},"gold":{"min":"100","max":"250"}}}');
  assert.deepEqual(ids(filterQuoteDisplay(quotes,"funds",v).rows),["الف","ج","د"]);
  assert.deepEqual(ids(filterQuoteDisplay(quotes,"gold",v).rows),ids(quotes));
  assert.equal(filterQuoteDisplay(quotes,"funds",decodeQuotePreferences('{"views":{"funds":{"min":"500","max":"250"}}}')).invalid,true);
});
test("saved preferences are scoped by category and corrupt data falls back",()=>{
  assert.deepEqual(decodeQuotePreferences("{broken"),DEFAULT_PREFS);
  const p=decodeQuotePreferences(JSON.stringify({pins:[quotePinKey("stocks","ج"),quotePinKey("stocks","ج"),5],favoritesOnly:true,compact:true}));
  assert.equal(p.pins.length,1);
  assert.deepEqual(ids(filterQuoteDisplay(quotes,"stocks",p).rows),["ج"]);
  assert.deepEqual(ids(filterQuoteDisplay(quotes,"funds",p).rows),[]);
});
