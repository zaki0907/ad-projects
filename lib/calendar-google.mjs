import {createHash, randomBytes, createCipheriv, createDecipheriv} from 'node:crypto';
import {addDays} from '../studio/model.mjs';

export const redirectUri = 'https://ad-projects-nine.vercel.app/api/calendar/callback';
export const calendarScope = 'https://www.googleapis.com/auth/calendar.app.created';
const googleApi = 'https://www.googleapis.com/calendar/v3';
const hash = value => createHash('sha256').update(value).digest('hex');
export function calendarEnabled(env = process.env) {
  return !!(env.GOOGLE_CALENDAR_CLIENT_ID && env.GOOGLE_CALENDAR_CLIENT_SECRET && /^[0-9a-f]{64}$/i.test(env.CALENDAR_TOKEN_KEY));
}
function cipherKey() { return Buffer.from(process.env.CALENDAR_TOKEN_KEY, 'hex'); }
export function seal(value, context) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', cipherKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), bytes].map(part => part.toString('base64url')).join('.');
}
export function unseal(value, context) {
  const [iv, tag, data] = value.split('.').map(part => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', cipherKey(), iv);
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
}
export function startConsent(owner, email) {
  const state = randomBytes(32).toString('base64url'), verifier = randomBytes(48).toString('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({client_id:process.env.GOOGLE_CALENDAR_CLIENT_ID, redirect_uri:redirectUri,
    response_type:'code', scope:'openid email ' + calendarScope, access_type:'offline', prompt:'consent select_account',
    state, code_challenge:createHash('sha256').update(verifier).digest('base64url'), code_challenge_method:'S256',
    ...(email ? {login_hint:email} : {})});
  return {url:url.href, cookie:seal(JSON.stringify({owner, state, verifier, until:Date.now()+600000}), 'oauth')};
}
export function readConsent(cookie, state) {
  const intent = JSON.parse(unseal(cookie, 'oauth'));
  if (!['me','a'].includes(intent.owner) || !state || intent.state !== state || intent.until < Date.now()) throw Error('invalid consent');
  return intent;
}
class GoogleError extends Error {
  constructor(status, reason) { super('Google request failed'); this.status=status; this.reason=reason; }
}
async function google(url, {timeout=6000, ...opts}={}) {
  const r = await fetch(url, {...opts, signal:AbortSignal.timeout(timeout)});
  const data = r.status === 204 ? {} : await r.json().catch(()=>({}));
  if (!r.ok) throw new GoogleError(r.status, typeof data.error==='string' ? data.error : data.error?.errors?.[0]?.reason);
  return data;
}
export const tokenExchange = args => google('https://oauth2.googleapis.com/token', {method:'POST', body:new URLSearchParams({
  client_id:process.env.GOOGLE_CALENDAR_CLIENT_ID, client_secret:process.env.GOOGLE_CALENDAR_CLIENT_SECRET,...args})});
export const googleIdentity = token => google('https://openidconnect.googleapis.com/v1/userinfo', {headers:{Authorization:'Bearer '+token}});
export function permittedAccount(owner, identity, boundEmail, leEmail=process.env.GOOGLE_CALENDAR_LE_EMAIL) {
  const email = identity.email?.toLowerCase(), le = leEmail?.trim().toLowerCase();
  if (!email || !identity.sub || identity.email_verified !== true) return false;
  if (boundEmail && boundEmail.toLowerCase() !== email) return false;
  return owner === 'a' ? !!le && email === le : owner === 'me' && email !== le;
}
export function calendarClient(accessToken) {
  return (path, method='GET', body, timeout) => google(googleApi + path,{method, timeout, headers:{
    Authorization:'Bearer '+accessToken, ...(body ? {'Content-Type':'application/json'} : {})}, ...(body ? {body:JSON.stringify(body)} : {})});
}
export function desiredEvents(state, owner) {
  const out = new Map();
  for (const project of state.projects) {
    if (project.status === 'completed') continue;
    for (const task of project.tasks) {
      if (task.owner !== owner || !task.due || task.status === 'done') continue;
      const key = hash(JSON.stringify([String(project.id),String(task.id ?? task.key)]));
      out.set(key, {summary:project.name+'｜'+task.name, start:{date:task.due}, end:{date:addDays(task.due,1)},
        transparency:'transparent', extendedProperties:{private:{studio:'ad-studio-v1',task:key}}});
    }
  }
  return out;
}
function matches(a,b) {
  return a.summary===b.summary && a.start?.date===b.start.date && a.end?.date===b.end.date && a.transparency===b.transparency;
}
export async function reconcileCalendar(api, calendarId, desired, deadline=Infinity) {
  const path='/calendars/'+encodeURIComponent(calendarId)+'/events';
  const remaining=new Map(desired), changes=[];
  let page;
  do {
    if(Date.now()>=deadline) return false;
    const params=new URLSearchParams({privateExtendedProperty:'studio=ad-studio-v1',maxResults:'2500',
      fields:'nextPageToken,items(id,summary,start,end,status,transparency,extendedProperties/private)'});
    if(page) params.set('pageToken',page);
    const data=await api(path+'?'+params);
    for(const event of data.items||[]) {
      const prop=event.extendedProperties?.private;
      if(event.status==='cancelled' || prop?.studio!=='ad-studio-v1' || !prop.task) continue;
      const target=remaining.get(prop.task);
      if(!target) changes.push({method:'DELETE',id:event.id});
      else {
        remaining.delete(prop.task);
        if(!matches(event,target)) changes.push({method:'PATCH',id:event.id,body:target});
      }
    }
    page=data.nextPageToken;
  } while(page);
  for(const [key,body] of remaining) changes.push({method:'POST',id:key,body});
  async function apply({method,id,body}) {
    if(method!=='POST') {
      try { await api(path+'/'+encodeURIComponent(id),method,body); }
      catch(e) { if(method!=='DELETE' || ![404,410].includes(e.status)) throw e; }
      return;
    }
    // Google retains IDs for deleted events. Try the next stable ID on restoration.
    for(let generation=0; Date.now()<deadline; generation++) {
      const eventId=hash(id+':'+generation), eventPath=path+'/'+eventId;
      try { await api(path,'POST',{id:eventId,...body}); return; }
      catch(e) { if(e.status!==409) throw e; }
      let current;
      try { current=await api(eventPath); }
      catch(e) { if(![404,410].includes(e.status)) throw e; }
      if(current?.status!=='cancelled' && current?.extendedProperties?.private?.task===id) {
        if(!matches(current,body)) await api(eventPath,'PATCH',body);
        return;
      }
      if(generation>=100) throw Error('calendar event ID unavailable');
    }
    throw Error('calendar sync timeout');
  }
  for(let i=0;i<changes.length;i+=3) {
    if(Date.now()>=deadline) return false;
    const applied=await Promise.allSettled(changes.slice(i,i+3).map(apply));
    const failure=applied.find(result=>result.status==='rejected');
    if(failure) throw failure.reason;
  }
  return true;
}
