import {desiredEvents,unseal} from '../lib/calendar-google.mjs';
import {larkConsent,larkReady,larkApi,larkEventKey} from '../lib/calendar-lark.mjs';
import {neon} from '@neondatabase/serverless';
import {protect} from '../lib/studio-auth.mjs';
import {calendarEnabled, startConsent} from '../lib/calendar-google.mjs';
import {calendarStatus, prepareCalendars, syncCalendars} from '../lib/calendar-store.mjs';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  const cron=req.method==='GET' && req.query.job==='retry' && process.env.CRON_SECRET &&
    req.headers.authorization==='Bearer '+process.env.CRON_SECRET;
  if(!cron && !protect(req,res)) return;
  if(!['GET','POST'].includes(req.method)) return res.status(405).end();
  if(!calendarEnabled() && !larkReady()) return res.status(req.method==='GET'?200:503).json({configured:false,people:[],error:'正式站尚未設定 Google 用戶端'});
  try {
    const sql=neon(process.env.DATABASE_URL);
    if(cron) { await syncCalendars(sql); return res.status(200).end(); }
    await prepareCalendars(sql);
    if(req.method==='GET') return res.json(await calendarStatus(sql));
    const {action,owner}=req.body||{};
    if(action==='verify-lark') {
      const [row]=await sql`SELECT calendar_id,refresh_secret FROM studio_google_calendars WHERE owner='me' AND subject LIKE 'lark:%'`;
      if(!row?.calendar_id || !row.refresh_secret) return res.status(409).json({error:'尚未連結'});
      const [workspace]=await sql`SELECT data FROM studio_state WHERE id=1`;
      const wanted=desiredEvents(workspace.data,'me'), matched=new Set();
      let sample=null;
      let recognized=0,duplicates=0,wrongDates=0,page='';
      const api=larkApi(JSON.parse(unseal(row.refresh_secret,'lark-me')).access);
      do {
        const params=new URLSearchParams({page_size:'500'});
        if(page)params.set('page_token',page);
        const result=await api('/'+encodeURIComponent(row.calendar_id)+'/events?'+params);
        for(const event of result.items||[]) {
          if(event.status==='cancelled')continue;
          const key=larkEventKey(event.description||'');
          if(!key)continue;
          recognized++;
          const target=wanted.get(key);
          if(!target)continue;
          if(!sample) {
            const detail=(await api('/'+encodeURIComponent(row.calendar_id)+'/events/'+encodeURIComponent(event.event_id))).event;
            sample={listed:[event.start_time,event.end_time,event.summary===target.summary],detail:[detail.start_time,detail.end_time,detail.summary===target.summary],wanted:[target.start,target.end]};
          }
          if(matched.has(key))duplicates++;
          matched.add(key);
          if(event.start_time?.date!==target.start.date || event.end_time?.date!==target.end.date || event.summary!==target.summary)wrongDates++;
        }
        page=result.has_more?result.page_token:'';
      } while(page);
      return res.json({sample,expected:wanted.size,recognized,matched:matched.size,duplicates,wrongDates});
    }
    if(action==='sync' || action==='retry') return res.json(await syncCalendars(sql,action==='sync'));
    if(!['me','a'].includes(owner)) return res.status(400).json({error:'請選擇負責人'});
    if(action==='connect' && owner==='me') {
      if(!larkReady()) return res.status(503).json({error:'請先設定 Lark 憑證'});
      const {url,cookie}=larkConsent();
      res.setHeader('Set-Cookie','__Host-lark-consent='+cookie+'; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax');
      return res.json({url});
    }
    if(action==='connect') {
      const [bound]=await sql`SELECT email FROM studio_google_calendars WHERE owner=${owner}`;
      const email=owner==='a'?process.env.GOOGLE_CALENDAR_LE_EMAIL:bound?.email;
      if(owner==='a' && !email) return res.status(503).json({error:'尚未設定 Le 的授權帳號'});
      const {url,cookie}=startConsent(owner,email);
      res.setHeader('Set-Cookie','__Host-studio-consent='+cookie+'; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax');
      return res.json({url});
    }
    if(action==='disconnect') {
      const changed=await sql`UPDATE studio_google_calendars SET refresh_secret=NULL,last_error=NULL,synced_revision=NULL
        WHERE owner=${owner} AND (lease_until IS NULL OR lease_until<now()) RETURNING owner`;
      if(!changed.length) return res.status(409).json({error:'行事曆忙碌中，請稍後再試'});
      return res.json(await calendarStatus(sql));
    }
    return res.status(400).json({error:'無效的行事曆操作'});
  } catch { return res.status(503).json({error:'暫時無法存取行事曆設定，請稍後再試'}); }
}
