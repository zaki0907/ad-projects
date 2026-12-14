import {larkConsent,larkReady} from '../lib/calendar-lark.mjs';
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
