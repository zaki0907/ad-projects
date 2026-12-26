import {neon} from '@neondatabase/serverless';
import {timingSafeEqual, createHash} from 'node:crypto';
import {
  prepareUsers, currentUser, startSession, endSession, login, createInvite, acceptInvite, hashPassword,
  checkPassword, verifyPassword, validateUserInput, normEmail, publicUser, newUserId
} from '../lib/users.mjs';

const keyMatches = key => {
  const expected = process.env.STUDIO_ACCESS_KEY;
  if (!expected || expected.length < 32) return false;
  const h = x => createHash('sha256').update(String(x)).digest();
  return timingSafeEqual(h(key), h(expected));
};
const sameOrigin = req => !req.headers.origin || new URL(req.headers.origin).host === req.headers.host;
const inviteUrl = (req, token) => `https://${req.headers.host}/#invite=${token}`;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).end();
  if (req.method === 'POST' && !sameOrigin(req)) return res.status(403).json({error: '來源不正確'});
  try {
    const sql = neon(process.env.DATABASE_URL);
    await prepareUsers(sql);
    const me = await currentUser(sql, req);
    if (req.method === 'GET') {
      const [{count}] = await sql`SELECT count(*)::int AS count FROM studio_users`;
      return res.json({user: publicUser(me), needsSetup: count === 0});
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const {action} = body;

    if (action === 'setup') {
      if (!keyMatches(body.key)) return res.status(401).json({error: '工作室存取碼不正確'});
      validateUserInput({...body, role: 'admin', person: 'me'});
      checkPassword(body.password);
      const id = newUserId(), hash = await hashPassword(body.password);
      // Only succeeds while no account exists, so the shared key cannot create a second admin later.
      const rows = await sql`INSERT INTO studio_users(id,email,name,role,person,status,password_hash)
        SELECT ${id},${normEmail(body.email)},${body.name.trim()},'admin','me','active',${hash}
        WHERE NOT EXISTS (SELECT 1 FROM studio_users) RETURNING *`;
      if (!rows.length) return res.status(409).json({error: '已經建立過管理者，請直接登入'});
      await startSession(sql, res, id);
      return res.json({user: publicUser(rows[0])});
    }
    if (action === 'recover') {
      // Lets whoever holds the shared studio key reset an administrator's password when it is lost.
      if (!keyMatches(body.key)) return res.status(401).json({error: '工作室存取碼不正確'});
      checkPassword(body.password);
      const rows = await sql`UPDATE studio_users SET password_hash=${await hashPassword(body.password)}, status='active', failed_logins=0, locked_until=NULL
        WHERE email=${normEmail(body.email)} AND role='admin' RETURNING *`;
      if (!rows.length) {
        const admins = await sql`SELECT email FROM studio_users WHERE role='admin' ORDER BY created_at`;
        return res.status(404).json({error: '找不到這個 Email 的管理者帳號。目前的管理者 Email：' + admins.map(a => a.email).join('、')});
      }
      await sql`DELETE FROM studio_sessions WHERE user_id=${rows[0].id}`;
      await sql`DELETE FROM studio_invites WHERE user_id=${rows[0].id}`;
      await startSession(sql, res, rows[0].id);
      return res.json({user: publicUser(rows[0])});
    }
    if (action === 'login') {
      const user = await login(sql, body.email, String(body.password || ''));
      await startSession(sql, res, user.id);
      return res.json({user: publicUser(user)});
    }
    if (action === 'accept') {
      const user = await acceptInvite(sql, body.token, body.password);
      await startSession(sql, res, user.id);
      return res.json({user: publicUser(user)});
    }
    if (!me) return res.status(401).json({error: '請先登入'});
    if (action === 'logout') { await endSession(sql, req, res); return res.json({ok: true}); }
    if (action === 'password') {
      if (!await verifyPassword(String(body.current || ''), me.password_hash)) return res.status(400).json({error: '目前密碼不正確'});
      checkPassword(body.password);
      await sql`UPDATE studio_users SET password_hash=${await hashPassword(body.password)} WHERE id=${me.id}`;
      await sql`DELETE FROM studio_sessions WHERE user_id=${me.id}`;
      await startSession(sql, res, me.id);
      return res.json({ok: true});
    }

    if (action === 'email') {
      if (!await verifyPassword(String(body.current || ''), me.password_hash)) return res.status(400).json({error: '目前密碼不正確'});
      const email = normEmail(body.email);
      validateUserInput({email, name: me.name, role: me.role, person: me.person});
      const rows = await sql`UPDATE studio_users SET email=${email} WHERE id=${me.id}
        AND NOT EXISTS (SELECT 1 FROM studio_users WHERE email=${email} AND id<>${me.id}) RETURNING *`;
      if (!rows.length) return res.status(409).json({error: '這個 Email 已經被其他帳號使用'});
      return res.json({user: publicUser(rows[0])});
    }

    if (action === 'review-seen') {
      // Remembers, per account, the latest year-end review the person has finished reading.
      const year = Number(body.year);
      if (!Number.isInteger(year) || year < 2026 || year > 2100) return res.status(400).json({error: '年份不正確'});
      const [row] = await sql`UPDATE studio_users SET review_seen=GREATEST(COALESCE(review_seen,0),${year}) WHERE id=${me.id} RETURNING review_seen`;
      return res.json({reviewSeen: row.review_seen});
    }

    // Everything below manages other accounts.
    if (me.role !== 'admin') return res.status(403).json({error: '只有管理者可以管理帳戶'});
    if (action === 'list') {
      const users = await sql`SELECT * FROM studio_users ORDER BY created_at`;
      return res.json({users: users.map(publicUser)});
    }
    if (action === 'invite') {
      validateUserInput(body);
      const id = newUserId();
      const rows = await sql`INSERT INTO studio_users(id,email,name,role,person,status)
        VALUES(${id},${normEmail(body.email)},${body.name.trim()},${body.role},${body.person},'invited')
        ON CONFLICT(email) DO NOTHING RETURNING *`;
      if (!rows.length) return res.status(409).json({error: '這個 Email 已經在成員名單裡'});
      return res.json({user: publicUser(rows[0]), link: inviteUrl(req, await createInvite(sql, id))});
    }
    const [target] = await sql`SELECT * FROM studio_users WHERE id=${String(body.id || '')}`;
    if (!target) return res.status(404).json({error: '找不到這個帳號'});
    if (action === 'reset') {
      if (target.status === 'disabled') return res.status(400).json({error: '請先重新啟用這個帳號'});
      // A reset link lets the person choose a new password; current sessions end once it is used.
      return res.json({link: inviteUrl(req, await createInvite(sql, target.id))});
    }
    if (action === 'update') {
      const next = {role: body.role ?? target.role, person: body.person ?? target.person, status: body.status ?? target.status};
      validateUserInput({email: target.email, name: body.name ?? target.name, role: next.role, person: next.person});
      if (!['active', 'invited', 'disabled'].includes(next.status)) return res.status(400).json({error: '狀態不正確'});
      if (target.id === me.id && (next.role !== 'admin' || next.status === 'disabled')) return res.status(400).json({error: '不能移除自己的管理權限或停用自己'});
      if (next.status === 'active' && target.status === 'disabled' && !target.password_hash) next.status = 'invited';
      const name = String(body.name ?? target.name).trim();
      // The update is refused inside SQL if it would leave no active administrator.
      const rows = await sql`UPDATE studio_users SET name=${name},role=${next.role},person=${next.person},status=${next.status}
        WHERE id=${target.id} AND (
          (${next.role}='admin' AND ${next.status}='active') OR
          EXISTS (SELECT 1 FROM studio_users WHERE id<>${target.id} AND role='admin' AND status='active'))
        RETURNING *`;
      if (!rows.length) return res.status(400).json({error: '至少要保留一位啟用中的管理者'});
      if (next.status === 'disabled') {
        await sql`DELETE FROM studio_sessions WHERE user_id=${target.id}`;
        await sql`DELETE FROM studio_invites WHERE user_id=${target.id}`;
      }
      return res.json({user: publicUser(rows[0])});
    }
    return res.status(400).json({error: '未知的操作'});
  } catch (e) {
    if (e instanceof SyntaxError) return res.status(400).json({error: '資料格式錯誤'});
    if (e.code) { console.error('Auth storage failed:', e.code); return res.status(500).json({error: '帳戶服務暫時無法使用，請稍後再試'}); }
    return res.status(400).json({error: e.message});
  }
}
