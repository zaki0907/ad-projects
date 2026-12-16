import test from 'node:test';
import assert from 'node:assert/strict';
import {hashPassword,verifyPassword,checkPassword,readCookie,sessionCookie,validateUserInput} from '../lib/users.mjs';
import {viewFor,mergeSave,seesAll} from '../lib/visibility.mjs';
test('passwords are salted scrypt hashes',async()=>{
 const a=await hashPassword('correct horse'),b=await hashPassword('correct horse');
 assert.notEqual(a,b);assert.ok(await verifyPassword('correct horse',a));assert.equal(await verifyPassword('wrong',a),false);assert.equal(await verifyPassword('x','plain'),false);
 assert.throws(()=>checkPassword('short'));
});
test('session cookie is HttpOnly, Secure and readable back',()=>{
 assert.match(sessionCookie('abc'),/^studio_session=abc; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=\d+$/);
 assert.equal(readCookie({headers:{cookie:'a=1; studio_session=tok%3D; b=2'}},'studio_session'),'tok=');
 assert.equal(readCookie({headers:{}},'studio_session'),'');
});
test('account input is validated',()=>{
 assert.throws(()=>validateUserInput({email:'bad',name:'A',role:'admin',person:'me'}));
 assert.throws(()=>validateUserInput({email:'a@b.tw',name:'A',role:'owner',person:'me'}));
 assert.doesNotThrow(()=>validateUserInput({email:'a@b.tw',name:'A',role:'partner',person:'a'}));
});
const state=()=>({settings:{people:[{id:'me',split:7000},{id:'a',split:7000}],partnerSeesAll:false},projects:[{id:'p',split:{me:10,a:20}}],licenses:[{id:'l'}],licensePayments:[{id:'x'}],audit:[{at:'1',message:'old'}]});
const partner={role:'partner',person:'a'},admin={role:'admin',person:'me'};
test('partners see everything unless an admin turns it off',()=>{
 const s=state();assert.equal(seesAll(s,admin),true);assert.equal(seesAll(s,partner),false);s.settings.partnerSeesAll=true;assert.equal(seesAll(s,partner),true);delete s.settings.partnerSeesAll;assert.equal(seesAll(s,partner),true);
});
test('hidden view removes the other split and licence income; save restores them',()=>{
 const cur=state(),v=viewFor(cur,partner);
 assert.equal(v.projects[0].split.me,null);assert.equal(v.projects[0].split.a,20);assert.deepEqual(v.licensePayments,[]);assert.equal(cur.projects[0].split.me,10);
 v.projects[0].split.a=25;v.settings.partnerSeesAll=true;v.projects.push({id:'new',split:{me:null,a:5}});
 const saved=mergeSave(v,cur,partner);
 assert.deepEqual(saved.projects[0].split,{me:10,a:25});assert.equal(saved.projects[1].split.me,7000);assert.equal(saved.settings.partnerSeesAll,false);assert.equal(saved.licensePayments.length,1);
 assert.throws(()=>mergeSave({...v,projects:[]},cur,partner),/不能刪除/);
 assert.equal(mergeSave(v,cur,admin),v);
});
