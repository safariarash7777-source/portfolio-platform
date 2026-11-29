import assert from "node:assert/strict";
import test from "node:test";
import { buildQuoteBubbleSnapshot, buildQuoteBubbles, quoteDirection, quoteGroups } from "./quote-board";
import type { IrCommodityRow, IrRow } from "./market-ir";
const row = (id: string, price: number, unit: IrRow["unit"] = "toman", sourceTime = "16:59"): IrRow =>
  ({ id, faName: id, price, unit, sourceDate: "1405/09/05", sourceTime });
const now = Date.parse("2026-11-26T13:45:00Z");
const gram = row("IR_GOLD_18K", 25_797_800), coin = row("IR_COIN_EMAMI", 264_735_000);
const usd = row("USD", 292_890), spot = row("XAUUSD", 3_628, "usd");
test("aligned price inputs are used for signed, unit-specific backend estimates", () => {
  const out = buildQuoteBubbles([gram, coin, spot], [usd], now);
  assert.equal(out.IR_COIN_EMAMI?.amount, 12_958_791);
  assert.equal(out.IR_GOLD_18K?.basis, "world-spot");
  assert.equal(out.IR_COIN_EMAMI?.quality, "aligned");
});
test("no fabricated bubble for missing, divergent, future or unusably old source values", () => {
  assert.equal(buildQuoteBubbles([gram, coin], [usd], now).IR_GOLD_18K, null);
  assert.equal(buildQuoteBubbles([gram, coin, {...spot, sourceDate: "1405/09/04"}], [usd], now).IR_GOLD_18K, null);
  assert.equal(buildQuoteBubbles([gram, coin, spot], [usd], now - 3600_000).IR_COIN_EMAMI, null);
  assert.equal(buildQuoteBubbles([gram, coin, spot], [usd], now + 96*3600_000).IR_COIN_EMAMI, null);
  assert.equal(buildQuoteBubbles([gram, coin, spot], [usd], now + 24*3600_000).IR_COIN_EMAMI?.quality, "stored");
});
test("directions compare accepted prices; no movement on first read or identical updates", () => {
  assert.deepEqual([quoteDirection(undefined, 10), quoteDirection(10, 10), quoteDirection(10, 15), quoteDirection(15, 10)], [null, null, "up", "down"]);
});
test("groups retain supplied instrument coverage and global units", () => {
  const rows = quoteGroups({ir:{gold:[gram, coin, spot], currency:[usd]}, goldGlobal:[{...spot,id:"pax-gold"}]});
  assert.deepEqual(rows[0].rows.map(q => q.id), [gram.id, coin.id, spot.id, "pax-gold"]);
  assert.equal(rows[0].rows.at(-1)?.unit, "usd");
});
test("only current, non-retained accepted observations qualify to trigger a price animation", async () => {
  const { acceptsQuoteTick } = await import("./quote-board");
  const feed = { availability:{iran:{families:{gold:{state:"stale", sourceState:"received"}}}} };
  assert.equal(acceptsQuoteTick(feed,"gold",gram,{...gram,price:1},now), true);
  assert.equal(acceptsQuoteTick(feed,"gold",{...gram,sourceTime:"—"},gram,now), false);
  assert.equal(acceptsQuoteTick(feed,"gold",gram,{...gram,sourceTime:"17:00"},now), false);
  assert.equal(acceptsQuoteTick(feed,"gold",gram,gram,now+3600_000), false);
  assert.equal(acceptsQuoteTick({ availability:{iran:{families:{gold:{state:"ready", retained:true}}}} },"gold",gram,gram,now), false);
});

const localAg: IrCommodityRow = {
  id:"IR_SILVER_999",name:"نقره ۹۹۹",unit:"تومان",price:436_000,
  changePercent:null,date:"1405/09/05",time:"16:59",timeUnix:null,massUnit:"g",purityPermille:999,
};
const worldAg: IrCommodityRow = {
  id:"XAGUSD",name:"انس نقره",unit:"دلار",price:43.51,
  changePercent:null,date:"1405/09/05",time:"16:59",timeUnix:null,
};
test("silver uses explicit same-clock local gram and 999 purity versus USD troy ounce and free USD", () => {
  const out=buildQuoteBubbleSnapshot([gram,coin,spot],[usd],now,[localAg,worldAg]);
  assert.deepEqual(out.quoteBubbles.IR_SILVER_999,{amount:26_692,percent:6.52,fairValue:409_308,basis:"world-silver-spot",quality:"aligned"});
  assert.equal(out.quoteBubbleAbsence.IR_SILVER_999,undefined);
  assert.equal(out.quoteBubbles.IR_COIN_EMAMI?.fairValue,251_776_209);
  assert.equal(out.quoteBubbles.IR_COIN_EMAMI?.amount,12_958_791);
});
test("silver fails closed when only the global quote is present, local metadata is absent, or units are incompatible", () => {
  const cases:[IrCommodityRow[],string][]=[
    [[worldAg],"missing-quote"],[[localAg],"missing-benchmark"],
    [[worldAg,{...localAg,massUnit:undefined}],"unknown-unit"],
    [[worldAg,{...localAg,purityPermille:925}],"unknown-unit"],
    [[worldAg,{...localAg,unit:"ریال"}],"unknown-unit"],
    [[{...worldAg,massUnit:"g"},localAg],"unknown-unit"],
    [[{...worldAg,name:null},localAg],"unknown-unit"],
    [[worldAg,localAg,localAg],"missing-quote"],
  ];
  for(const [rows,reason] of cases){
    const out=buildQuoteBubbleSnapshot([gram,coin,spot],[usd],now,rows);
    assert.equal(out.quoteBubbles.IR_SILVER_999,null);
    assert.equal(out.quoteBubbleAbsence.IR_SILVER_999,reason);
  }
});
test("silver rejects mismatched or invalid clocks; aligned archived data is not called live", () => {
  const out=(r:IrCommodityRow,t=now)=>buildQuoteBubbleSnapshot([gram,coin,spot],[usd],t,[localAg,r]);
  assert.equal(out({...worldAg,time:"16:00"}).quoteBubbleAbsence.IR_SILVER_999,"misaligned");
  assert.equal(out({...worldAg,time:"18:00"}).quoteBubbleAbsence.IR_SILVER_999,"invalid-clock");
  assert.equal(out({...worldAg,date:null,time:null}).quoteBubbleAbsence.IR_SILVER_999,"invalid-clock");
  assert.equal(out({...worldAg,timeUnix:Date.parse("2026-11-26T13:30:00Z")/1000}).quoteBubbleAbsence.IR_SILVER_999,"invalid-clock");
  assert.equal(out({...worldAg,timeUnix:Date.parse("2026-11-26T13:29:32Z")/1000}).quoteBubbles.IR_SILVER_999?.quality,"aligned");
  assert.equal(out(worldAg,now+86400_000).quoteBubbles.IR_SILVER_999?.quality,"stored");
  assert.equal(out(worldAg,now+4*86400_000).quoteBubbleAbsence.IR_SILVER_999,"expired");
});
test("retained capture: global silver alone, gold clocks differ, and Emami is a stored estimate", () => {
  const globalSilver: IrCommodityRow={id:"XAGUSD",name:"انس نقره",price:43.51,unit:"دلار",
    date:"1405/09/06",time:"20:23",timeUnix:1795798412,changePercent:4.79};
  const out=buildQuoteBubbleSnapshot([gram,coin,{...spot,sourceDate:"1405/09/06",sourceTime:"20:23"}],[usd],
    Date.parse("2026-11-27T18:00:00Z"),[globalSilver]);
  assert.equal(out.quoteBubbles.IR_GOLD_18K,null);
  assert.equal(out.quoteBubbleAbsence.IR_GOLD_18K,"misaligned");
  assert.equal(out.quoteBubbles.IR_COIN_EMAMI?.quality,"stored");
  assert.equal(out.quoteBubbles.IR_SILVER_999,null);
  assert.equal(out.quoteBubbleAbsence.IR_SILVER_999,"missing-quote");
});
