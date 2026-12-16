import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentShares,personIncome} from '../studio/model.mjs';
const p={fee:10000,client:'甲',split:{me:4000,a:4000}};
test('shares follow the split ratio and the rest is retained',()=>{
 assert.deepEqual(paymentShares(p,{amount:5000}),{me:2000,a:2000,studio:1000});
 assert.equal(paymentShares({fee:100,split:{me:null,a:null}},{amount:100}),null);
 assert.deepEqual(paymentShares(p,{amount:300},'license'),{me:300,a:0,studio:0});
});
test('person income separates received, pending, months and clients',()=>{
 const rows=[{project:p,type:'production',payment:{amount:5000,received:true,actual:'2026-11-03',auto:true}},{project:p,type:'production',payment:{amount:5000,received:false}},{project:{fee:1,split:{me:null,a:null}},type:'production',payment:{amount:1,received:true}},{project:p,type:'license',payment:{amount:700,received:true,actual:'2026-12-01'}}];
 const r=personIncome(rows);
 assert.equal(r.me.received,2700);assert.equal(r.me.pending,2000);assert.equal(r.me.auto,2000);assert.equal(r.a.received,2000);assert.equal(r.studio.received,1000);
 assert.deepEqual(r.me.byMonth,{'2026-11':2000,'2026-12':700});assert.equal(r.a.byClient['甲'],2000);assert.equal(r.unknown,1);
});
test('partial splits count only the visible person and flag the rest',()=>{
 const q={fee:100,client:'乙',split:{me:null,a:40}},rows=[{project:q,type:'production',payment:{amount:100,received:true,actual:'2026-10-01'}}];
 assert.deepEqual(paymentShares(q,{amount:100}),{me:null,a:40,studio:null});
 const own=personIncome(rows,['a']);assert.equal(own.a.received,40);assert.equal(own.unknown,0);
 const both=personIncome(rows);assert.equal(both.a.received,40);assert.equal(both.unknown,1);assert.equal(both.studio.received,0);
});
