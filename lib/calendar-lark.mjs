import {randomBytes} from 'node:crypto';
import {seal,unseal} from './calendar-google.mjs';
export const larkRedirect='https://ad-projects-nine.vercel.app/api/calendar/lark';
export const larkReady=()=>Boolean(process.env.LARK_APP_ID && process.env.LARK_APP_SECRET && process.env.CALENDAR_TOKEN_KEY);
export function larkConsent() {
  const state=randomBytes(32).toString('base64url');
  const url=new URL('https://accounts.larksuite.com/open-apis/authen/v1/authorize');
  url.search=new URLSearchParams({client_id:process.env.LARK_APP_ID,redirect_uri:larkRedirect,response_type:'code',scope:'calendar:calendar offline_access',state});
  return {url:url.href,cookie:seal(JSON.stringify({state,expires:Date.now()+600000}),'lark-intent')};
}
export function validIntent(cookie,state) {
  const intent=JSON.parse(unseal(cookie,'lark-intent'));
  return !!state && intent.state===state && intent.expires>Date.now();
}
async function request(path,method,body,token) {
  const res=await fetch('https://open.larksuite.com/open-apis/'+path,{method,signal:AbortSignal.timeout(6000),
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  const json=await res.json();
  if(!res.ok || json.code || json.error) throw Error('Lark '+(json.code||res.status));
  return json.data??json;
}
export const exchangeLark=args=>request('authen/v2/oauth/token','POST',{
  client_id:process.env.LARK_APP_ID,client_secret:process.env.LARK_APP_SECRET,...args});
export const larkIdentity=token=>request('authen/v1/user_info','GET',null,token);
export const larkApi=token=>(path,method='GET',body)=>request('calendar/v4/calendars'+path,method,body,token);
export function larkEventKey(description='') {
  const plain=description.replace(/<[^>]*>/g,'').replace(/&nbsp;|&#160;/g,' ').trim();
  return /^AD Studio\s*·\s*([a-f0-9]{64})$/.exec(plain)?.[1];
}
export async function reconcileLark(api,id,desired,deadline) {
  const path='/'+encodeURIComponent(id)+'/events';
  const remaining=new Map(desired),changes=[];
  let page='';
  do {
    if(Date.now()>deadline)return false;
    const params=new URLSearchParams({page_size:'500'});
    if(page)params.set('page_token',page);
    const result=await api(path+'?'+params);
    for(const event of result.items||[]) {
      const key=larkEventKey(event.description||'');
      if(!key||event.status==='cancelled')continue;
      const target=remaining.get(key), eventPath=path+'/'+encodeURIComponent(event.event_id);
      if(!target)changes.push([eventPath,'DELETE']);
      else {
        remaining.delete(key);
        if(event.summary!==target.summary||event.start_time?.date!==target.start.date||event.end_time?.date!==target.end.date)
          changes.push([eventPath,'PATCH',eventBody(key,target)]);
      }
    }
    page=result.has_more?result.page_token:'';
  }while(page);
  for(const [key,target] of remaining)changes.push([path,'POST',eventBody(key,target)]);
  for(const args of changes){if(Date.now()>deadline)return false;await api(...args);}
  return true;
}
function eventBody(key,target) {
  return {summary:target.summary,description:'AD Studio · '+key,start_time:{date:target.start.date},end_time:{date:target.start.date},free_busy_status:'free'};
}
export async function syncLark(sql,connection,lease,desired,deadline) {
  const tokens=JSON.parse(unseal(connection.refresh_secret,'lark-me'));
  if(tokens.expires<Date.now()+60000) {
    const result=await exchangeLark({grant_type:'refresh_token',refresh_token:tokens.refresh});
    Object.assign(tokens,tokenBundle(result));
    await sql`UPDATE studio_google_calendars SET refresh_secret=${seal(JSON.stringify(tokens),'lark-me')} WHERE owner='me' AND lease=${lease}`;
  }
  const api=larkApi(tokens.access);
  let id=connection.calendar_id;
  if(!id) {
    const {calendar}=await api('','POST',{summary:'AD Studio · 我',permissions:'private'});
    id=calendar.calendar_id;
    await sql`UPDATE studio_google_calendars SET calendar_id=${id} WHERE owner='me' AND lease=${lease}`;
  }
  return reconcileLark(api,id,desired,deadline);
}
export function tokenBundle(result) {
  if(!result.access_token||!result.refresh_token||!result.expires_in)throw Error('Lark authorization incomplete');
  return {access:result.access_token,refresh:result.refresh_token,expires:Date.now()+Number(result.expires_in)*1000};
}
