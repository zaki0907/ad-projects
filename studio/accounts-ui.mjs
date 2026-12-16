// Sign-in screens and the accounts page. Talks to /api/auth; the session lives in an HttpOnly cookie.
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const ROLE = {admin: '管理者', partner: '夥伴'}, STATUS = {active: '已啟用', invited: '等待設定密碼', disabled: '已停用'};

export async function authCall(body) {
  const r = await fetch('/api/auth', body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(d.error || '帳戶服務暫時無法使用');
  return d;
}

export const inviteToken = () => location.hash.startsWith('#invite=') ? location.hash.slice(8) : '';

// Shows the right screen (set password from a link, first-time setup, or sign in) inside `main`.
// Resolves once the person is signed in.
export function signIn(main, setStatus) {
  return new Promise(async resolve => {
    const token = inviteToken();
    let mode = token ? 'accept' : 'login';
    if (!token) { try { if ((await authCall()).needsSetup) mode = 'setup'; } catch {} }
    const draw = () => {
    const fields = {
      accept: `<h1>設定密碼</h1><p class="mini">設定好密碼後就會登入，之後用 Email 和這組密碼登入。</p>
        <label class="field">新密碼（至少 10 個字元）<input name="password" type="password" autocomplete="new-password" minlength="10" required></label>
        <label class="field">再輸入一次<input name="confirm" type="password" autocomplete="new-password" minlength="10" required></label>`,
      setup: `<h1>建立管理者帳號</h1><p class="mini">第一次使用個人帳號：輸入原本的工作室存取碼，建立你自己的管理者帳號。建立後存取碼就不能再用來登入。</p>
        <label class="field">原本的工作室存取碼<input name="key" type="password" autocomplete="off" required></label>
        <label class="field">你的名稱<input name="name" maxlength="40" required></label>
        <label class="field">Email<input name="email" type="email" autocomplete="username" required></label>
        <label class="field">密碼（至少 10 個字元）<input name="password" type="password" autocomplete="new-password" minlength="10" required></label>`,
      login: `<h1>登入工作室</h1>
        <label class="field">Email<input name="email" type="email" autocomplete="username" required></label>
        <label class="field">密碼<input name="password" type="password" autocomplete="current-password" required></label>
        <p class="mini">夥伴忘記密碼，請管理者在「帳戶」頁產生重設連結。管理者忘記密碼可以<button type="button" class="link" id="to-recover">用工作室存取碼重設</button>。</p>`,
      recover: `<h1>重設管理者密碼</h1><p class="mini">輸入原本的工作室存取碼和你的管理者 Email，設定新密碼後會直接登入。</p>
        <label class="field">原本的工作室存取碼<input name="key" type="password" autocomplete="off" required></label>
        <label class="field">管理者 Email<input name="email" type="email" autocomplete="username" required></label>
        <label class="field">新密碼（至少 10 個字元）<input name="password" type="password" autocomplete="new-password" minlength="10" required></label>
        <p class="mini"><button type="button" class="link" id="to-login">回到登入</button></p>`
    }[mode];
    setStatus('尚未登入');
    main.innerHTML = `<section class="panel login-panel"><div class="panel-body"><form id="auth-form">${fields}<button class="primary" type="submit">${{login: '登入', setup: '建立並登入', recover: '重設並登入', accept: '設定密碼並登入'}[mode]}</button><p class="note amber" id="auth-error" hidden></p></form></div></section>`;
    const form = main.querySelector('#auth-form');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form)), err = form.querySelector('#auth-error');
      try {
        if (mode === 'accept' && f.password !== f.confirm) throw Error('兩次輸入的密碼不一樣');
        const d = await authCall(mode === 'accept' ? {action: 'accept', token, password: f.password} : {action: mode, ...f});
        if (mode === 'accept') history.replaceState(null, '', location.pathname + '#overview');
        resolve(d.user);
      } catch (x) { err.textContent = x.message; err.hidden = false; }
    });
    form.querySelector('#to-recover')?.addEventListener('click', () => { mode = 'recover'; draw(); });
    form.querySelector('#to-login')?.addEventListener('click', () => { mode = 'login'; draw(); });
    };
    draw();
  });
}

let users = null, lastLink = null, currentViewer = null;
export function accountsView({viewer, localPreview, seesAllSetting, people}) {
  currentViewer = viewer;
  if (localPreview) return `<section class="panel"><div class="panel-body"><p>本機預覽沒有帳戶功能。上線後每個人用自己的 Email 和密碼登入。</p></div></section>`;
  const mine = `<section class="panel"><div class="panel-title"><h2>我的帳號</h2><button class="link" id="logout">登出</button></div><div class="panel-body">
    <p>${esc(viewer.name)} · ${esc(viewer.email)} · ${ROLE[viewer.role]}</p>
    <form id="password-form" class="form-grid"><label class="field">目前密碼<input name="current" type="password" autocomplete="current-password" required></label><label class="field">新密碼（至少 10 個字元）<input name="password" type="password" autocomplete="new-password" minlength="10" required></label><div><button class="primary" type="submit">更改密碼</button></div></form>
    <form id="email-form" class="form-grid"><label class="field">新的 Email<input name="email" type="email" autocomplete="username" value="${esc(viewer.email)}" required></label><label class="field">目前密碼<input name="current" type="password" autocomplete="current-password" required></label><div><button type="submit">更改 Email</button></div></form></div></section>`;
  if (viewer.role !== 'admin') return mine;
  if (!users) { authCall({action: 'list'}).then(d => { users = d.users; document.dispatchEvent(new Event('accounts-loaded')); }).catch(e => document.dispatchEvent(new CustomEvent('accounts-error', {detail: e.message}))); }
  const person = id => esc(people.find(p => p.id === id)?.name || id);
  const list = !users ? '<p class="mini">讀取中…</p>' : users.map(u => `<div class="account-row"><div><strong>${esc(u.name)}${u.id === viewer.id ? ' <small>（你）</small>' : ''}</strong><small>${esc(u.email)} · 對應「${person(u.person)}」的分配${u.lastLogin ? ' · 最近登入 ' + esc(String(u.lastLogin).slice(0, 10)) : ''}</small></div>
    <span class="badge ${u.status === 'active' ? 'green' : u.status === 'invited' ? 'amber' : ''}">${STATUS[u.status]}</span>
    <select data-account-role="${esc(u.id)}" aria-label="${esc(u.name)} 的角色" ${u.id === viewer.id ? 'disabled' : ''}>${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <select data-account-person="${esc(u.id)}" aria-label="${esc(u.name)} 對應的分配">${people.map(p => `<option value="${p.id}" ${u.person === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    ${u.id === viewer.id ? '' : `<button data-account-reset="${esc(u.id)}" ${u.status === 'disabled' ? 'disabled' : ''}>${u.status === 'invited' ? '重新產生邀請連結' : '產生重設密碼連結'}</button><button data-account-status="${esc(u.id)}" data-to="${u.status === 'disabled' ? 'active' : 'disabled'}">${u.status === 'disabled' ? '重新啟用' : '停用'}</button>`}</div>`).join('');
  return mine + `<section class="panel"><div class="panel-title"><h2>成員</h2><span class="mini">至少保留一位啟用中的管理者</span></div><div class="panel-body">${list}
    ${lastLink ? `<div class="note"><b>${esc(lastLink.name)} 的連結</b>（7 天內有效，只能用一次）<div class="link-copy"><input readonly value="${esc(lastLink.link)}" id="invite-link" aria-label="邀請連結"><button id="copy-link">複製</button></div><small>請用 LINE 或其他私訊傳給對方，不要貼在公開的地方。</small></div>` : ''}</div></section>
  <section class="panel"><div class="panel-title"><h2>邀請夥伴</h2></div><div class="panel-body"><form id="invite-form" class="form-grid">
    <label class="field">名稱<input name="name" maxlength="40" required></label><label class="field">Email<input name="email" type="email" required></label>
    <label class="field">角色<select name="role"><option value="partner">夥伴</option><option value="admin">管理者</option></select></label>
    <label class="field">對應分配對象<select name="person">${people.map(p => `<option value="${p.id}" ${p.id === 'a' ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <div><button class="primary" type="submit">產生邀請連結</button></div></form>
    <p class="mini">送出後會產生一條連結，對方打開後設定自己的密碼就能登入。</p></div></section>
  <section class="panel"><div class="panel-title"><h2>權限</h2></div><div class="panel-body">
    <table class="perm"><thead><tr><th></th><th>管理者</th><th>夥伴</th></tr></thead><tbody>
    ${[['查看與編輯專案、排程、收款', '✓', '✓'], ['查看自己的收入分析', '✓', '✓'], ['查看對方與工作室收入、授權費', '✓', seesAllSetting ? '✓' : '—'], ['管理後台設定、備份與還原', '✓', '—'], ['管理帳戶', '✓', '—']].map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</tbody></table>
    <label class="check"><input type="checkbox" id="partner-sees-all" ${seesAllSetting ? 'checked' : ''}> 夥伴可以查看全部財務（對方與工作室收入、授權費）</label>
    <p class="mini">關閉後，夥伴登入時伺服器不會傳送對方的分配金額與授權費資料，而不只是畫面上隱藏。</p></div></section>`;
}

// Wires the accounts page. `rerender` redraws the page; `toast` shows a message; `saveSeesAll` persists the toggle.
export function bindAccounts({rerender, toast, saveSeesAll}) {
  document.addEventListener('accounts-loaded', rerender);
  document.addEventListener('accounts-error', e => toast(e.detail));
  const refresh = async () => { users = (await authCall({action: 'list'})).users; rerender(); };
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.id === 'logout') { await authCall({action: 'logout'}); location.hash = ''; location.reload(); }
      if (b.id === 'copy-link') { await navigator.clipboard.writeText(document.querySelector('#invite-link').value); toast('已複製連結'); }
      if (b.dataset.accountReset) { const u = users.find(x => x.id === b.dataset.accountReset), d = await authCall({action: 'reset', id: u.id}); lastLink = {name: u.name, link: d.link}; await refresh(); }
      if (b.dataset.accountStatus) { const u = users.find(x => x.id === b.dataset.accountStatus); if (b.dataset.to === 'disabled' && !confirm(`停用 ${u.name}？對方會立即登出，資料不會刪除。`)) return; await authCall({action: 'update', id: u.id, status: b.dataset.to}); await refresh(); toast(b.dataset.to === 'disabled' ? '已停用 ' + u.name : '已重新啟用 ' + u.name); }
    } catch (x) { toast(x.message); }
  });
  document.addEventListener('change', async e => {
    const el = e.target;
    try {
      if (el.dataset.accountRole) { await authCall({action: 'update', id: el.dataset.accountRole, role: el.value}); await refresh(); toast('已更新角色'); }
      if (el.dataset.accountPerson) { await authCall({action: 'update', id: el.dataset.accountPerson, person: el.value}); await refresh(); toast('已更新對應分配'); }
      if (el.id === 'partner-sees-all') await saveSeesAll(el.checked);
    } catch (x) { toast(x.message); await refresh().catch(() => {}); }
  });
  document.addEventListener('submit', async e => {
    if (!['invite-form', 'password-form', 'email-form'].includes(e.target.id)) return;
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      if (e.target.id === 'invite-form') { const d = await authCall({action: 'invite', ...f}); lastLink = {name: d.user.name, link: d.link}; await refresh(); toast('已產生邀請連結'); }
      else if (e.target.id === 'email-form') { const d = await authCall({action: 'email', ...f}); currentViewer.email = d.user.email; if (users) await refresh(); else rerender(); toast('Email 已改成 ' + d.user.email + '，下次請用這個 Email 登入'); }
      else { await authCall({action: 'password', ...f}); e.target.reset(); toast('密碼已更新，其他裝置需要重新登入'); }
    } catch (x) { toast(x.message); }
  });
}
