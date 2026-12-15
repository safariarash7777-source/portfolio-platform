import test from "node:test";
import assert from "node:assert/strict";
import { installmentTotals,validateInstallmentRequest, type InstallmentPayment, type InstallmentPaymentRequest } from "./installmentPayments";
import { installmentHttp } from "./installmentServer";
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const row=(n:number,amount=300):InstallmentPayment=>({id:id(n),version:n,payment_key:id(n),action:"record",debt_key:"loan",due_on:"2026-11-17",installment_toman:1000,amount_toman:amount,principal_toman:null,interest_toman:null,cash_matches:true});
const input:InstallmentPaymentRequest={expectedOwnerId:id(9),clientToken:'test',baseVersion:0,paymentKey:id(1),action:'record',holdingVersionId:id(2),debtKey:'loan',cashVersionId:id(3),entryKey:'expense'};
test('partial installments sum without subtracting debt or inventing principal',()=>{const x=installmentTotals([row(1),row(2,200)])[0];assert.equal(x.paidToman,500);assert.equal(x.remainingToman,500);assert.equal(row(1).principal_toman,null);});
test('cash correction makes totals unknown instead of trusting superseded payment',()=>{const x=installmentTotals([{...row(1),cash_matches:false}])[0];assert.equal(x.paidToman,null);assert.equal(x.remainingToman,null);assert.equal(x.needsReconciliation,true);});
test('void retains history while removing allocation',()=>{assert.deepEqual(installmentTotals([row(1),{...row(2),payment_key:id(1),action:'void'}]),[]);});
test('conflicting installment amounts are not silently combined',()=>{assert.equal(installmentTotals([row(1),{...row(2),installment_toman:1200}])[0].remainingToman,null);});
test('unknown principal cannot be passed as zero and duplicate versions fail',()=>{assert.throws(()=>installmentTotals([{...row(1),principal_toman:0} as unknown as InstallmentPayment]));assert.throws(()=>installmentTotals([row(1),row(1)]));});
test('request rejects financial overrides and validates identity/version',()=>{assert.deepEqual(validateInstallmentRequest(input),input);assert.throws(()=>validateInstallmentRequest({...input,amountToman:1}));assert.throws(()=>validateInstallmentRequest({...input,baseVersion:0.1}));});
const request=(body:unknown=input,origin='https://site.test')=>new Request('https://site.test/api/personal-finance/installments',{method:'POST',headers:{origin},body:JSON.stringify(body)});
function db(owner=id(9)){let calls=0;return {count:()=>calls,connect:async()=>({authenticate:async()=>({user:{id:owner},error:false}),rpc:async()=>{calls++;return {data:{id:id(4),version:1,reused:false,request:input},error:null};}})};}
test('cross origin and owner mismatch make no RPC write',async()=>{const d=db();assert.equal((await installmentHttp(request(input,'https://other.test'),d.connect)).status,403);assert.equal(d.count(),0);const e=db(id(8));assert.equal((await installmentHttp(request(),e.connect)).status,403);assert.equal(e.count(),0);});
test('successful receipt is validated and private',async()=>{const d=db(),r=await installmentHttp(request(),d.connect);assert.equal(r.status,201);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(d.count(),1);});
test('unconfirmed network write is reported once without retry',async()=>{let calls=0;const r=await installmentHttp(request(),async()=>({authenticate:async()=>({user:{id:id(9)},error:false}),rpc:async()=>{calls++;throw Error('lost');}}));assert.equal(r.status,503);assert.equal((await r.json()).error,'WRITE_UNCONFIRMED');assert.equal(calls,1);});
test('bounded body and bad version never reach RPC',async()=>{const d=db();assert.equal((await installmentHttp(request({...input,clientToken:'x'.repeat(5000)}),d.connect)).status,400);assert.equal((await installmentHttp(request({...input,baseVersion:-1}),d.connect)).status,400);assert.equal(d.count(),0);});

test("only the configured HTTPS preview origin may write behind the pilot proxy",async()=>{
 const d=db(),origin="https://pilot.example";
 assert.equal((await installmentHttp(request(),d.connect,origin)).status,403);
 assert.equal(d.count(),0);
 assert.equal((await installmentHttp(request(input,origin),d.connect,origin)).status,201);
 assert.equal(d.count(),1);
});
