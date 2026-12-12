import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkGrowth} from './disk-growth';
const D=86400000, G=2**30, now=D*100;
function check(free:number,prior:unknown=[],ffree=80,blocks=102){
 return checkGrowth(()=>({bsize:G,blocks,bfree:free+2,bavail:free,files:100,ffree}),()=>prior,now);
}
const old=(free:number,days=1)=>({key:'capacity_trend',capacity:100*G,available:free*G,at:now-days*D});
test('cold start, invalid samples and resizing do not fabricate forecasts',()=>{
 assert.equal(check(60).state,'unknown');
 assert.equal(check(60,[null,old(90,5),old(101),old(99,-1)]).state,'unknown');
 assert.equal(check(60,[old(90)],80,150).state,'unknown');
 assert.equal(check(60,[old(50)]).state,'ok');
});
test('reserved blocks, inodes and missing history cannot hide low space',()=>{
 assert.equal(check(25).state,'stale'); assert.equal(check(10).state,'failed');
 assert.equal(check(60,null,5).state,'failed'); assert.equal(check(100,null,101).state,'unknown');
});
test('faster of daily and weekly net growth determines warning',()=>{
 assert.equal(check(40,[old(40),old(75,7)]).state,'failed');
 assert.equal(check(40,[old(41)]).state,'stale');
 assert.equal(check(40,[old(42,7)]).state,'stale');
 assert.equal(check(80,[old(81,7)]).state,'ok');
});