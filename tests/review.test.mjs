import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewYear,yearReview} from '../studio/model.mjs';

const pay=(amount,actual,extra={})=>({id:String(Math.random()),label:'',amount,expected:'',actual,received:!!actual,...extra});
const task=(owner,extra)=>({id:String(Math.random()),key:'k',name:'t',owner,due:'',status:'todo',hours:null,allocations:[],...extra});
const state=()=>({version:2,settings:{people:[{id:'me',name:'我'},{id:'a',name:'Le'}]},vendors:[{id:'v1',name:'小花美妝',aliases:['小花美妝股份有限公司']}],
 projects:[
  // opened 2026, closed and paid in two instalments, one of them in 2027
  {id:'p1',name:'母親節',client:'小花美妝股份有限公司',vendorId:'v1',status:'completed',completedAt:'2026-05-20',created:'2026-03-01',fee:100000,cost:0,split:{me:40000,a:40000},
   payments:[pay(60000,'2026-05-20'),pay(40000,'2027-01-05')],tasks:[task('me',{hours:5,due:'2026-04-01'}),task('a',{hours:9,allocations:[{date:'2026-04-02',hours:3},{date:'2027-01-02',hours:4}]})]},
  // opened 2025, paid in 2026: counts in 2026 income but not in the 2026 signed total
  {id:'p2',name:'舊案',client:'森林咖啡',status:'completed',completedAt:'2026-01-10',created:'2025-11-01',fee:30000,cost:0,split:{me:15000,a:15000},payments:[pay(30000,'2026-01-10')],tasks:[]},
  // opened 2026, still invoicing with nothing received and no instalments yet
  {id:'p3',name:'聖誕',client:'Sakura',status:'invoicing',created:'2026-11-01',fee:20000,cost:0,split:{me:10000,a:10000},payments:[],tasks:[]},
  // opened 2026 but waiting for confirmation: excluded from the signed total and from hours
  {id:'p4',name:'香氛',client:'Aroma',status:'pending',created:'2026-12-01',fee:26000,cost:0,split:{me:null,a:null},payments:[],tasks:[task('me',{hours:8,due:'2026-12-10'})]},
  // ongoing with a partial payment received in 2026
  {id:'p5',name:'保養品',client:'小花美妝',vendorId:'v1',status:'ongoing',created:'2026-12-05',fee:48000,cost:0,split:{me:24000,a:24000},payments:[pay(12000,'2026-12-20'),pay(36000,'')],tasks:[]}
 ],licenses:[{id:'c1',projectId:'p1'}],licensePayments:[{id:'l1',contractId:'c1',amount:5000,actual:'2026-07-01',received:true}]});

test('the review appears from 31 December and from 2026 on',()=>{
 assert.equal(reviewYear('2026-12-30'),null);
 assert.equal(reviewYear('2026-12-31'),2026);
 assert.equal(reviewYear('2027-03-01'),2026);
 assert.equal(reviewYear('2027-12-31'),2027);
});

test('income counts only money received inside the year, by month',()=>{
 const r=yearReview(state(),2026);
 assert.equal(r.received,60000+30000+12000+5000);
 assert.equal(r.license,5000);
 assert.equal(r.months[0].amount,30000);assert.equal(r.months[4].amount,60000);assert.equal(r.months[6].amount,5000);assert.equal(r.months[11].amount,12000);
 assert.equal(r.months.reduce((n,m)=>n+m.amount,0),r.received);
 assert.equal(r.closed,2);
 assert.equal(r.average,Math.round((60000+30000+12000)/3));
});

test('signed total covers projects opened in the year except pending ones',()=>{
 const r=yearReview(state(),2026);
 assert.equal(r.opened,4);assert.equal(r.pendingOpened,1);
 assert.equal(r.signedTotal,100000+20000+48000);
 // p1 still owes 40,000 (paid in 2027), p3 owes its whole fee, p5 owes 36,000
 assert.equal(r.signedUnpaid,40000+20000+36000);
 // money still owed today: p1's second instalment has since arrived, p3 owes its whole fee
 assert.equal(r.billing,20000);
});

test('shares, hours, vendors and carried-over projects',()=>{
 const r=yearReview(state(),2026);
 assert.equal(r.shares.me,24000+15000+6000+5000);
 assert.equal(r.shares.a,24000+15000+6000);
 assert.equal(r.shares.studio,12000+0+0);
 assert.deepEqual(r.hours,{me:5,a:3});
 assert.deepEqual(r.vendors.map(v=>[v.name,v.count,v.amount]),[['小花美妝',2,72000],['森林咖啡',1,30000]]);
 assert.deepEqual(r.carry.map(p=>p.id),['p3','p5','p4']);
});

test('a partner who may not see the other share gets null for it',()=>{
 const r=yearReview(state(),2026,['a']);
 assert.equal(r.shares.me,null);assert.equal(r.shares.studio,null);
 assert.equal(r.shares.a,24000+15000+6000);
});
