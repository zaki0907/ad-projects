import {neon} from '@neondatabase/serverless';
import {seal} from '../../lib/calendar-google.mjs';
import {exchangeLark,larkIdentity,larkRedirect,validIntent,tokenBundle} from '../../lib/calendar-lark.mjs';
import {prepareCalendars,syncCalendars} from '../../lib/calendar-store.mjs';
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  if(req.method!=='GET')return res.status(405).end();
  const back=result=>res.redirect(303,'/?calendar='+result+'#settings');
  const cookie=(req.headers.cookie||'').match(/(?:^|;\s*)__Host-lark-consent=([^;]+)/)?.[1];
  res.setHeader('Set-Cookie','__Host-lark-consent=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
  try{if(!validIntent(cookie,req.query.state))return back('expired');}catch{return back('expired');}
  if(!req.query.code)return back('cancelled');
  try {
    const auth=await exchangeLark({grant_type:'authorization_code',code:req.query.code,redirect_uri:larkRedirect});
    const tokens=tokenBundle(auth), user=await larkIdentity(tokens.access);
    if(!user.open_id) return back('account');
    const subject='lark:'+user.open_id, secret=seal(JSON.stringify(tokens),'lark-me');
    const sql=neon(process.env.DATABASE_URL);
    await prepareCalendars(sql);
    const rows=await sql`INSERT INTO studio_google_calendars(owner,subject,email,refresh_secret) VALUES('me',${subject},${user.name||'Lark'},${secret})
      ON CONFLICT(owner) DO UPDATE SET subject=EXCLUDED.subject,email=EXCLUDED.email,refresh_secret=EXCLUDED.refresh_secret,
      calendar_id=CASE WHEN studio_google_calendars.subject=EXCLUDED.subject THEN studio_google_calendars.calendar_id END,
      synced_revision=NULL,last_error=NULL WHERE (studio_google_calendars.subject=EXCLUDED.subject OR
      (studio_google_calendars.refresh_secret IS NULL AND studio_google_calendars.subject NOT LIKE 'lark:%'))
      AND (studio_google_calendars.lease_until IS NULL OR studio_google_calendars.lease_until<now()) RETURNING owner`;
    if(!rows.length)return back('account');
    await syncCalendars(sql).catch(()=>{});
    return back('lark-connected');
  } catch{return back('lark-error');}
}
