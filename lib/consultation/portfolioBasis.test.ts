import assert from "node:assert/strict";
import test from "node:test";
import { consultationPortfolioBasis as check } from "./portfolioBasis";

function sample(): Parameters<typeof check>[0] {
  const owner = "10000000-0000-4000-8000-000000000001";
  const id = "20000000-0000-4000-8000-000000000002";
  const scope = "30000000-0000-4000-8000-000000000003";
  const day = "2026-12-12";
  const included = {
    positionKey:"gold", symbol:null, manualLabel:"synthetic", assetClass:"gold", qty:null, unit:"گرم",
    costBasis:null, asOf:day, ownershipPct:50, valuationMode:"declared" as const, declaredValue:2000000,
    valuationStatus:"valid" as const, valuationAsOf:day, valuationSource:"test-source",
  };
  return {
    now:new Date("2026-12-12T10:00:00Z"), earliestAllowedDay:"2026-12-10", clientId:owner, holdingsOwnerId:owner,
    expected:{holdingsVersionId:id,scopeReviewId:scope},
    holdings:{id,version:2,positions:[included,{...included,positionKey:"home",declaredValue:9000000000}]},
    review:{id:scope,scopeVersion:1,holdingVersion:2,holdingVersionId:id,rulesVersion:"member-selected.v0.1",
      memberConfirmedAt:"2026-12-12T08:00:00Z",assignments:[{positionKey:"gold",use:"allocatable"},{positionKey:"home",use:"excluded"}]},
    prices:[],
  };
}
test("included ownership only, no excluded key, synthetic input remains immutable",()=>{
  const data=sample(), original=structuredClone(data), result=check(data);
  assert.equal(result.status,"valued");assert.equal(result.totalToman,1000000);
  assert.deepEqual(result.includedKeys,["gold"]);assert.ok(!JSON.stringify(result).includes("home"));
  assert.deepEqual(data,original);
});
test("no total for swapped owner, revised scope, missing policy, stale, future, unknown or estimated values",()=>{
  for(const change of [
    (s:ReturnType<typeof sample>)=>{s.holdingsOwnerId=s.holdings.id;},
    (s:ReturnType<typeof sample>)=>{s.expected.holdingsVersionId=s.clientId;},
    (s:ReturnType<typeof sample>)=>{s.expected.scopeReviewId=s.holdings.id;},
    (s:ReturnType<typeof sample>)=>{s.review=null;},
    (s:ReturnType<typeof sample>)=>{s.review!.holdingVersion++;},
    (s:ReturnType<typeof sample>)=>{s.review!.assignments=[{positionKey:"gold",use:"allocatable"}];},
    (s:ReturnType<typeof sample>)=>{s.earliestAllowedDay=null;},
    (s:ReturnType<typeof sample>)=>{s.holdings.positions[0].asOf="2024-01-01";},
    (s:ReturnType<typeof sample>)=>{s.holdings.positions[0].valuationAsOf="2026-12-09";},
    (s:ReturnType<typeof sample>)=>{s.holdings.positions[0].valuationAsOf="2026-12-13";},
    (s:ReturnType<typeof sample>)=>{s.holdings.positions[0].valuationStatus="estimated";},
    (s:ReturnType<typeof sample>)=>{s.holdings.positions[0].declaredValue=null;},
  ]){
    const data=sample();change(data);const result=check(data);
    assert.equal(result.status,"blocked");assert.equal(result.totalToman,null);
  }
});
test("same-day contradictory market quotes cannot be settled by row order",()=>{
  const data=sample();
  Object.assign(data.holdings.positions[0],{valuationMode:"market",symbol:"نماد",manualLabel:null,unit:"سهم",qty:10});
  const price={symbol:"نماد",trade_date:"2026-12-12",close:2000,last_price:null,source:"test"};
  data.prices=[price,price];assert.equal(check(data).totalToman,1000);
  for(const rows of [[price,{...price,close:3000}],[{...price,close:3000},price],[price,{...price,source:"other"}]]){
    data.prices=rows;assert.equal(check(data).status,"blocked");
  }
});
