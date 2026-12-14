import {larkReady,syncLark} from './calendar-lark.mjs';
import {randomUUID} from 'node:crypto';
import {calendarEnabled, calendarClient, desiredEvents, reconcileCalendar, tokenExchange, unseal} from './calendar-google.mjs';

export async function prepareCalendars(sql) {
  await sql`CREATE TABLE IF NOT EXISTS studio_google_calendars (
    owner text PRIMARY KEY CHECK(owner IN ('me','a')), subject text NOT NULL UNIQUE, email text NOT NULL,
    refresh_secret text, calendar_id text, synced_revision text, last_sync timestamptz,
    last_error text, lease text, lease_until timestamptz)`;
}
export async function bindCalendar(sql,owner,user,secret) {
  const rows=await sql`INSERT INTO studio_google_calendars(owner,subject,email,refresh_secret)
    VALUES(${owner},${user.sub},${user.email.toLowerCase()},${secret})
    ON CONFLICT(owner) DO UPDATE SET refresh_secret=EXCLUDED.refresh_secret,email=EXCLUDED.email,
    synced_revision=NULL,last_error=NULL WHERE studio_google_calendars.subject=EXCLUDED.subject RETURNING owner`;
  return rows.length===1;
}
async function syncOwner(sql,owner,force) {
  const lease=randomUUID();
  const rows=await sql`UPDATE studio_google_calendars SET lease=${lease},lease_until=now()+interval '80 seconds'
    WHERE owner=${owner} AND refresh_secret IS NOT NULL AND (lease_until IS NULL OR lease_until<now())
    AND (${force} OR synced_revision IS DISTINCT FROM (SELECT revision FROM studio_state WHERE id=1)) RETURNING *`;
  if(!rows.length) return;
  const connection=rows[0], deadline=Date.now()+18000;
  try {
    const [workspace]=await sql`SELECT data,revision FROM studio_state WHERE id=1`;
    let complete;
    if(connection.subject.startsWith('lark:')) {
      complete=await syncLark(sql,connection,lease,desiredEvents(workspace.data,owner),deadline);
    } else {
      const refresh=unseal(connection.refresh_secret,owner);
      const token=await tokenExchange({grant_type:'refresh_token',refresh_token:refresh});
      const api=calendarClient(token.access_token);
      let calendarId=connection.calendar_id;
      if(!calendarId) {
        const person=workspace.data.settings.people.find(p=>p.id===owner);
        const calendar=await api('/calendars','POST',{summary:'AD Studio · '+person.name,timeZone:'Asia/Taipei'});
        calendarId=calendar.id;
        await sql`UPDATE studio_google_calendars SET calendar_id=${calendarId} WHERE owner=${owner} AND lease=${lease}`;
      }
      complete=await reconcileCalendar(api,calendarId,desiredEvents(workspace.data,owner),deadline);
    }
    await sql`UPDATE studio_google_calendars SET lease=NULL,lease_until=NULL,last_error=NULL,
      synced_revision=CASE WHEN ${complete} THEN ${workspace.revision} ELSE NULL END,
      last_sync=CASE WHEN ${complete} THEN now() ELSE last_sync END WHERE owner=${owner} AND lease=${lease}`;
  } catch(error) {
    const message=connection.subject.startsWith('lark:')?'Lark 同步尚未完成，請重試或重新授權。':error.reason==='invalid_grant'?'Google 授權已失效，請重新連結。':
      error.status===403?'Google 未允許這次同步，請確認已勾選行事曆權限後重試。':'Google 同步尚未完成，請稍後重試。';
    await sql`UPDATE studio_google_calendars SET lease=NULL,lease_until=NULL,synced_revision=NULL,last_error=${message}
      WHERE owner=${owner} AND lease=${lease}`;
  }
}
export async function calendarStatus(sql) {
  const rows=await sql`SELECT owner,email,CASE WHEN subject LIKE 'lark:%' THEN 'lark' ELSE 'google' END AS provider,refresh_secret IS NOT NULL AS connected,last_sync,last_error,
    synced_revision IS NOT DISTINCT FROM (SELECT revision FROM studio_state WHERE id=1) AS current
    FROM studio_google_calendars`;
  return {configured:calendarEnabled(),larkConfigured:larkReady(),people:rows};
}
export async function syncCalendars(sql,force=false) {
  if(!calendarEnabled() && !larkReady()) return {configured:false,people:[]};
  await prepareCalendars(sql);
  const connections=await sql`SELECT owner FROM studio_google_calendars WHERE refresh_secret IS NOT NULL`;
  await Promise.all(connections.map(({owner})=>syncOwner(sql,owner,force)));
  return calendarStatus(sql);
}
