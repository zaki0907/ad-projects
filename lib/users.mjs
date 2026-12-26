// Individual accounts for the studio. Passwords are scrypt-hashed; sessions and invite links are
// random tokens stored only as SHA-256 hashes. The shared STUDIO_ACCESS_KEY is used once, to create
// the first administrator, and is not accepted as a login afterwards.
import {randomBytes, scrypt as scryptCb, timingSafeEqual, createHash, randomUUID} from 'node:crypto';
import {promisify} from 'node:util';

const scrypt = promisify(scryptCb);
export const SESSION_COOKIE = 'studio_session';
const SESSION_DAYS = 30, INVITE_DAYS = 7, MAX_FAILS = 8, LOCK_MINUTES = 15;
export const ROLES = ['admin', 'partner'], PEOPLE = ['me', 'a'];

const sha = x => createHash('sha256').update(x).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, {N: 16384, r: 8, p: 1});
  return 'scrypt$' + salt.toString('base64') + '$' + key.toString('base64');
}
export async function verifyPassword(password, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {N: 16384, r: 8, p: 1});
  return timingSafeEqual(key, expected);
}
export function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 10) throw Error('密碼至少需要 10 個字元');
  if (password.length > 200) throw Error('密碼太長');
}
export const normEmail = e => String(e || '').trim().toLowerCase();
export function checkEmail(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw Error('Email 格式不正確');
}

export function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}
export function sessionCookie(token, maxAge = SESSION_DAYS * 86400) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

let ready;
export const prepareUsers = sql => ready ??= Promise.all([
  sql`CREATE TABLE IF NOT EXISTS studio_users (
    id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL,
    role text NOT NULL CHECK(role IN ('admin','partner')), person text NOT NULL CHECK(person IN ('me','a')),
    status text NOT NULL CHECK(status IN ('active','invited','disabled')), password_hash text,
    failed_logins integer NOT NULL DEFAULT 0, locked_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), last_login timestamptz)`,
  sql`CREATE TABLE IF NOT EXISTS studio_sessions (
    token_hash text PRIMARY KEY, user_id text NOT NULL, expires_at timestamptz NOT NULL)`,
  sql`CREATE TABLE IF NOT EXISTS studio_invites (
    token_hash text PRIMARY KEY, user_id text NOT NULL, expires_at timestamptz NOT NULL)`
]).then(() => sql`ALTER TABLE studio_users ADD COLUMN IF NOT EXISTS review_seen integer`)
  .catch(e => { ready = undefined; throw e; });

export const publicUser = u => u && ({id: u.id, email: u.email, name: u.name, role: u.role, person: u.person, status: u.status, lastLogin: u.last_login || null, reviewSeen: u.review_seen ?? null});

export async function currentUser(sql, req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const rows = await sql`SELECT u.* FROM studio_sessions s JOIN studio_users u ON u.id=s.user_id
    WHERE s.token_hash=${sha(token)} AND s.expires_at>now() AND u.status='active'`;
  return rows[0] || null;
}
export async function startSession(sql, res, userId) {
  const token = newToken();
  await sql`INSERT INTO studio_sessions(token_hash,user_id,expires_at) VALUES(${sha(token)},${userId},now()+make_interval(days=>${SESSION_DAYS}))`;
  await sql`UPDATE studio_users SET last_login=now(), failed_logins=0, locked_until=NULL WHERE id=${userId}`;
  await sql`DELETE FROM studio_sessions WHERE expires_at<now()`;
  res.setHeader('Set-Cookie', sessionCookie(token));
}
export async function endSession(sql, req, res) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await sql`DELETE FROM studio_sessions WHERE token_hash=${sha(token)}`;
  res.setHeader('Set-Cookie', sessionCookie('', 0));
}

// Shared guard for API routes. Returns the signed-in user or answers 401/403 and returns null.
export async function requireUser(sql, req, res, {admin = false} = {}) {
  res.setHeader('Cache-Control', 'no-store');
  await prepareUsers(sql);
  const user = await currentUser(sql, req);
  if (!user) { res.status(401).json({error: '請先登入'}); return null; }
  if (admin && user.role !== 'admin') { res.status(403).json({error: '只有管理者可以進行這個操作'}); return null; }
  return user;
}

export async function login(sql, email, password) {
  const [user] = await sql`SELECT * FROM studio_users WHERE email=${normEmail(email)}`;
  const fail = Error('Email 或密碼不正確');
  if (!user || user.status !== 'active') { await hashPassword('timing-padding'); throw fail; }
  if (user.locked_until && new Date(user.locked_until) > new Date()) throw Error(`嘗試次數過多，請 ${LOCK_MINUTES} 分鐘後再試`);
  if (!await verifyPassword(password, user.password_hash)) {
    await sql`UPDATE studio_users SET failed_logins=failed_logins+1,
      locked_until=CASE WHEN failed_logins+1>=${MAX_FAILS} THEN now()+make_interval(mins=>${LOCK_MINUTES}) ELSE locked_until END WHERE id=${user.id}`;
    throw fail;
  }
  return user;
}

export async function createInvite(sql, userId) {
  const token = newToken();
  await sql`DELETE FROM studio_invites WHERE user_id=${userId}`;
  await sql`INSERT INTO studio_invites(token_hash,user_id,expires_at) VALUES(${sha(token)},${userId},now()+make_interval(days=>${INVITE_DAYS}))`;
  return token;
}
export async function acceptInvite(sql, token, password) {
  checkPassword(password);
  const [row] = await sql`DELETE FROM studio_invites WHERE token_hash=${sha(String(token || ''))} AND expires_at>now() RETURNING user_id`;
  if (!row) throw Error('邀請連結無效或已過期，請請管理者重新產生');
  const hash = await hashPassword(password);
  const [user] = await sql`UPDATE studio_users SET password_hash=${hash}, status='active', failed_logins=0, locked_until=NULL
    WHERE id=${row.user_id} AND status<>'disabled' RETURNING *`;
  if (!user) throw Error('這個帳號已停用');
  await sql`DELETE FROM studio_sessions WHERE user_id=${user.id}`;
  return user;
}

export function validateUserInput({email, name, role, person}) {
  checkEmail(normEmail(email));
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) throw Error('請填寫名稱（40 字以內）');
  if (!ROLES.includes(role)) throw Error('角色不正確');
  if (!PEOPLE.includes(person)) throw Error('對應分配對象不正確');
}
export const newUserId = () => randomUUID();
export const tokenHash = sha;
