import {neon} from '@neondatabase/serverless';
import {calendarScope, googleIdentity, permittedAccount, readConsent, redirectUri, seal, tokenExchange} from '../../lib/calendar-google.mjs';
import {bindCalendar, prepareCalendars, syncCalendars} from '../../lib/calendar-store.mjs';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  if(req.method!=='GET') return res.status(405).end();
  const cookie=(req.headers.cookie||'').match(/(?:^|;\s*)__Host-studio-consent=([^;]+)/)?.[1];
  res.setHeader('Set-Cookie','__Host-studio-consent=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
  const back=outcome=>res.redirect(303,'/?calendar='+outcome+'#settings');
  let intent;
  try { intent=readConsent(cookie,req.query.state); } catch { return back('expired'); }
  if(req.query.error || !req.query.code) return back('cancelled');
  try {
    const sql=neon(process.env.DATABASE_URL);
    const auth=await tokenExchange({grant_type:'authorization_code',code:req.query.code,redirect_uri:redirectUri,code_verifier:intent.verifier});
    if(!auth.refresh_token || !auth.scope?.split(' ').includes(calendarScope)) return back('permission');
    const user=await googleIdentity(auth.access_token);
    await prepareCalendars(sql);
    const [bound]=await sql`SELECT email FROM studio_google_calendars WHERE owner=${intent.owner}`;
    if(!permittedAccount(intent.owner,user,bound?.email)) return back('account');
    if(!await bindCalendar(sql,intent.owner,user,seal(auth.refresh_token,intent.owner))) return back('account');
    await syncCalendars(sql).catch(()=>{});
    return back('connected');
  } catch(e) { return back(e.code==='23505'?'account':'error'); }
}
