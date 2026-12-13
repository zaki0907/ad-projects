import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {startConsent, readConsent, seal, unseal, desiredEvents, reconcileCalendar, permittedAccount, calendarScope} from '../lib/calendar-google.mjs';

const task = {id:'first',owner:'a',name:'拍攝',due:'2028-02-29',status:'todo'};
function workspace(tasks) { return {projects:[{id:42,name:'春季廣告',status:'ongoing',tasks}]}; }

test('consent uses a short-lived browser binding, PKCE and an offline calendar grant',()=>{
  process.env.CALENDAR_TOKEN_KEY=randomBytes(32).toString('hex');
  const {cookie,url}=startConsent('a','le@example.test'), params=new URL(url).searchParams;
  assert.equal(params.get('access_type'),'offline');
  assert.equal(params.get('code_challenge_method'),'S256');
  assert.ok(params.get('scope').split(' ').includes(calendarScope));
  const state=params.get('state'), intent=readConsent(cookie,state);
  assert.equal(intent.owner,'a');
  assert.throws(()=>readConsent(cookie,'different'));
  assert.throws(()=>readConsent(seal(JSON.stringify({...intent,until:0}),'oauth'),state));
  const token=seal('test-refresh','a');
  assert.throws(()=>unseal(token,'me'));
  assert.equal(unseal(token,'a'),'test-refresh');
});
test('only the designated verified account can occupy Le’s slot',()=>{
  const le='le@example.test', identity={email:le.toUpperCase(),email_verified:true,sub:'le'};
  assert.ok(permittedAccount('a',identity,le,le));
  assert.equal(permittedAccount('me',identity,undefined,le),false);
  assert.equal(permittedAccount('a',{...identity,email:'other@example.test'},undefined,le),false);
  assert.equal(permittedAccount('a',{...identity,email_verified:false},undefined,le),false);
  assert.equal(permittedAccount('me',{...identity,email:'other@example.test'},'original@example.test',le),false);
});
test('all-day deadlines include only open assigned tasks, with an exclusive end date',()=>{
  const state=workspace([task,{...task,id:'other',owner:'me'},{...task,id:'undated',due:''},{...task,id:'done',status:'done'}]);
  state.projects.push({...state.projects[0],id:'closed',status:'completed'});
  const [event]=desiredEvents(state,'a').values();
  assert.equal(desiredEvents(state,'a').size,1);
  assert.deepEqual(event.start,{date:'2028-02-29'}); assert.deepEqual(event.end,{date:'2028-03-01'});
  assert.equal(event.summary,'春季廣告｜拍攝');
});
function fakeCalendar() {
  const events=new Map(), writes=[];
  const api=async(path,method='GET',body)=>{
    if(path.includes('?')) return {items:[...events.values()].filter(e=>e.status!=='cancelled')};
    const id=method==='POST'?body.id:path.split('/').pop();
    if(method==='POST' && events.has(id)) throw Object.assign(Error(),{status:409});
    if(method==='GET') return events.get(id);
    writes.push(method);
    events.set(id,method==='DELETE'?{id,status:'cancelled'}:{...events.get(id),id,...body});
  };
  return {api,events,writes};
}
test('create, repeat, reschedule, reassign, restore and clear without touching personal events',async()=>{
  const le=fakeCalendar(), me=fakeCalendar(), state=workspace([{...task}]);
  le.events.set('personal',{id:'personal',summary:'自己的行程'});
  const sync=async()=>{for(const [owner,remote] of [['a',le],['me',me]]) await reconcileCalendar(remote.api,owner,desiredEvents(state,owner));};
  await sync(); await sync(); assert.deepEqual(le.writes,['POST']); assert.deepEqual(me.writes,[]);
  const t=state.projects[0].tasks[0], first=[...le.events.values()].find(e=>e.start).id;
  t.due='2028-03-04'; await sync(); assert.equal(le.events.get(first).start.date,t.due); assert.deepEqual(le.writes,['POST','PATCH']);
  t.owner='me'; await sync(); assert.equal(le.events.get(first).status,'cancelled'); assert.deepEqual(me.writes,['POST']);
  t.owner='a'; await sync(); await sync(); assert.deepEqual(le.writes,['POST','PATCH','DELETE','POST']);
  t.due=''; await sync(); assert.deepEqual([...le.events.values()].filter(e=>e.status!=='cancelled').map(e=>e.id),['personal']);
});
test('a partial Google failure can be retried and pagination preserves user-created events',async()=>{
  const remote=fakeCalendar(), state=workspace([task,{...task,id:'second',name:'另一個節點'}]);
  let fail=true,pages=0;
  const api=async(path,method,body)=>{
    if(path.includes('?')&&!path.includes('pageToken'))return {items:[],nextPageToken:'two'};
    if(path.includes('pageToken'))pages++;
    if(method==='POST' && fail && body.summary.endsWith('另一個節點')) {fail=false;throw Error('temporary');}
    return remote.api(path,method,body);
  };
  await assert.rejects(reconcileCalendar(api,'a',desiredEvents(state,'a')));
  await reconcileCalendar(api,'a',desiredEvents(state,'a')); assert.equal(remote.events.size,2);
  assert.deepEqual(remote.writes,['POST','POST']); assert.equal(pages,2);
});
