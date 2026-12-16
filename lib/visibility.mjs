// What each account may see and change in the shared workspace.
// Administrators see everything. Partners see everything unless an administrator turns off
// settings.partnerSeesAll; then the other person's split and licence income are removed on the
// server before the workspace is sent, and restored from the database when a partner saves.
const clone = x => JSON.parse(JSON.stringify(x));
const other = person => person === 'me' ? 'a' : 'me';

export const seesAll = (state, user) => user.role === 'admin' || state.settings?.partnerSeesAll !== false;

export function viewFor(state, user) {
  if (seesAll(state, user)) return state;
  const s = clone(state), o = other(user.person);
  for (const p of s.projects) if (p.split) { p.split[o] = null; p.splitHidden = true; }
  for (const person of s.settings.people) if (person.id === o) person.split = 0;
  // Licence income belongs entirely to "me", so it is hidden from the other partner.
  if (o === 'me') { s.licenses = []; s.licensePayments = []; }
  s.audit = [];
  return s;
}

// Returns the state to store for a save by `user`, or throws when the change is not allowed.
export function mergeSave(incoming, current, user) {
  if (user.role === 'admin') return incoming;
  const next = clone(incoming);
  const ids = new Set(next.projects.map(p => p.id));
  if (current.projects.some(p => !ids.has(p.id))) throw Object.assign(Error('夥伴帳號不能刪除專案或還原備份'), {status: 403});
  // Settings (people, defaults, permissions, templates) are managed by administrators.
  next.settings = clone(current.settings);
  if (!seesAll(current, user)) {
    const o = other(user.person), byId = new Map(current.projects.map(p => [p.id, p]));
    for (const p of next.projects) {
      const before = byId.get(p.id);
      p.split = {...p.split, [o]: before ? before.split?.[o] ?? null : current.settings.people.find(x => x.id === o)?.split ?? null};
      delete p.splitHidden;
    }
    if (o === 'me') { next.licenses = clone(current.licenses || []); next.licensePayments = clone(current.licensePayments || []); }
    next.audit = [...(incoming.audit || []).filter(a => !current.audit?.some(b => b.at === a.at && b.message === a.message)), ...(current.audit || [])].slice(0, 500);
  }
  return next;
}
