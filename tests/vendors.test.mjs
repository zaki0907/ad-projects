import test from 'node:test';
import assert from 'node:assert/strict';
import {vendorKey,planVendorImport,applyVendorImport,linkVendor,mergeVendors,vendorSuggestions,vendorStats,validateVendors} from '../studio/model.mjs';
const st=()=>({projects:[{id:1,client:'小花美妝',fee:100,created:'2026-01-02'},{id:2,client:'小花美妝股份有限公司 ',fee:50,created:'2025-05-01'},{id:3,client:'Momo kids',fee:10},{id:4,client:'ＭＯＭＯ Kids',fee:20},{id:5,client:'小花',fee:5},{id:6,client:'',fee:1}]});
test('normalises width, case, spacing and company suffixes',()=>{assert.equal(vendorKey(' ＭＯＭＯ  Kids '),'momo kids');assert.equal(vendorKey('小花美妝股份有限公司'),'小花美妝')});
test('import groups spelling variants, keeps original text and skips blanks',()=>{
 const s=st(),plan=planVendorImport(s);assert.equal(plan.created,3);assert.equal(plan.unlinked,1);
 applyVendorImport(s,plan);assert.equal(s.projects[0].vendorId,s.projects[1].vendorId);assert.equal(s.projects[2].vendorId,s.projects[3].vendorId);
 assert.equal(s.projects[1].client,'小花美妝股份有限公司 ');assert.equal(s.projects[5].vendorId,undefined);assert.ok(validateVendors(s));
 assert.deepEqual(s.vendors[0].aliases,['小花美妝股份有限公司']);
 assert.equal(planVendorImport(s).created,0);
});
test('similar names are suggested, not merged, and merging relinks projects',()=>{
 const s=applyVendorImport(st());const sug=vendorSuggestions(s);assert.equal(sug.length,1);
 mergeVendors(s,sug[0][1].id,sug[0][0].id);assert.equal(s.vendors.length,2);assert.equal(s.projects[4].vendorId,s.projects[0].vendorId);assert.ok(s.vendors[0].aliases.includes('小花'));
});
test('stats count projects per vendor and filter by year',()=>{
 const s=applyVendorImport(st());const r=vendorStats(s);assert.equal(r[0].count,2);assert.equal(r[0].amount,150);assert.equal(r[0].last,'2026-01-02');
 assert.equal(vendorStats(s,'2025')[0].count,1);
});
test('linking a new or renamed client creates or reuses a vendor',()=>{
 const s=applyVendorImport(st());const p={id:9,client:'小花美妝公司'};s.projects.push(p);linkVendor(s,p);assert.equal(p.vendorId,s.projects[0].vendorId);
 const q={id:10,client:'新客戶'};s.projects.push(q);linkVendor(s,q);assert.equal(s.vendors.find(v=>v.id===q.vendorId).name,'新客戶');
});
test('validation rejects dangling vendor links',()=>{assert.throws(()=>validateVendors({vendors:[],projects:[{vendorId:'x'}]}))});
