import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStatusChange,defaultLegacySplits} from '../studio/model.mjs';
const project=()=>({status:'invoicing',payments:[{amount:100,received:false,expected:'2026-12-01',actual:''},{amount:50,received:true,expected:'',actual:'2026-11-01'},{amount:20,received:false,expected:'',actual:'',manual:true}]});
test('closing marks unpaid automatic payments received on the closing date',()=>{
 const p=project();const changed=applyStatusChange(p,'completed','2026-12-16');
 assert.equal(changed.length,1);assert.equal(p.payments[0].received,true);assert.equal(p.payments[0].actual,'2026-12-16');assert.equal(p.payments[0].auto,true);
 assert.equal(p.payments[1].actual,'2026-11-01');assert.equal(p.payments[2].received,false);assert.equal(p.completedAt,'2026-12-16');
});
test('reopening reverts only automatic receipts',()=>{
 const p=project();applyStatusChange(p,'completed','2026-12-16');p.payments[1].auto=false;
 const changed=applyStatusChange(p,'invoicing','2026-12-17');
 assert.equal(changed.length,1);assert.equal(p.payments[0].received,false);assert.equal(p.payments[0].actual,'');assert.equal(p.payments[1].received,true);assert.equal(p.completedAt,undefined);
});
test('hand-edited automatic receipts survive reopening',()=>{
 const p=project();applyStatusChange(p,'completed','2026-12-16');Object.assign(p.payments[0],{actual:'2026-12-20',manual:true,auto:false});
 assert.equal(applyStatusChange(p,'ongoing').length,0);assert.equal(p.payments[0].received,true);
});
test('same status is a no-op',()=>{const p=project();p.status='completed';assert.equal(applyStatusChange(p,'completed','2026-12-16').length,0);assert.equal(p.payments[0].received,false)});
test('legacy projects without split default to half of fee minus cost',()=>{
 const s={projects:[{migrationReview:true,fee:36000,cost:4000,split:{me:null,a:null}},{migrationReview:true,fee:100,cost:0,split:{me:30,a:null}},{fee:100,cost:0,split:{me:null,a:null}}]};
 assert.equal(defaultLegacySplits(s),1);assert.deepEqual(s.projects[0].split,{me:16000,a:16000});assert.equal(s.projects[0].splitDefaulted,true);
 assert.deepEqual(s.projects[1].split,{me:30,a:null});assert.deepEqual(s.projects[2].split,{me:null,a:null});
 assert.equal(defaultLegacySplits(s),0);
});
