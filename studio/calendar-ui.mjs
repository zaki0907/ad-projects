const title='行事曆連結';
export function calendarPanel(people,localPreview,esc) {
  const accounts=people.map(person=>`<div class="calendar-person" data-calendar-person="${esc(person.id)}">
    <strong>${esc(person.name)}</strong><span data-calendar-status role="status">讀取中…</span>
    <div class="button-row" data-calendar-buttons></div></div>`).join('');
  return `<section class="panel section-gap" id="calendar-panel"><div class="panel-title"><h2>${title}</h2></div>
    <div class="panel-body"><p class="sub">連結自己的帳號後，有截止日的待辦節點會寫入個人的 AD Studio 行事曆。首次連結也會帶入現有未結案專案的待辦。</p>
    ${localPreview?'<p class="mini">請在正式網站連結帳號。</p>':accounts}</div></section>`;
}
let retryTimer;
export function refreshCalendarPanel() {
  clearTimeout(retryTimer);
  const panel=document.querySelector('#calendar-panel');
  if(!panel?.querySelector('[data-calendar-person]')) return;
  calendarRequest().then(status=>paint(panel,status)).catch(error=>{
    for(const row of panel.querySelectorAll('[data-calendar-person]')) {
      row.querySelector('[data-calendar-status]').textContent=error.message;
      row.querySelector('[data-calendar-buttons]').replaceChildren(button('重新讀取',refreshCalendarPanel));
    }
  });
}
async function calendarRequest(body) {
  const response=await fetch('/api/calendar',{method:body?'POST':'GET',headers:{
    Authorization:'Bearer '+(sessionStorage.getItem('studio-access')||''),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if(!response.ok) throw Error(data.error||'無法讀取 Google 行事曆設定');
  return data;
}
function button(text,action) {
  const b=document.createElement('button'); b.type='button'; b.textContent=text; b.addEventListener('click',action);
  return b;
}
function paint(panel,data) {
  if(!panel.isConnected) return;
  const awaiting=data.people.some(p=>p.connected&&!p.current&&!p.last_error);
  if(awaiting) {
    clearTimeout(retryTimer);
    retryTimer=setTimeout(()=>{if(panel.isConnected) retryPending(panel)},3000);
  }
  for(const row of panel.querySelectorAll('[data-calendar-person]')) {
    const owner=row.dataset.calendarPerson, person=data.people.find(p=>p.owner===owner);
    const label=row.querySelector('[data-calendar-status]'), actions=row.querySelector('[data-calendar-buttons]');
    actions.replaceChildren();
    const useLark=owner==='me' && !(person?.connected && person.provider==='google');
    const provider=useLark?'Lark':'Google';
    if(!(useLark?data.larkConfigured:data.configured)) {label.textContent=provider+' · 等待正式站設定憑證';continue;}
    const email=person?.email||'', connected=person?.connected;
    const last=person?.last_sync ? new Date(person.last_sync).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}) : '';
    label.textContent=connected ? email+' · '+(person.last_error || (person.current?'已同步'+(last?' · '+last:''):'等待同步')) : '尚未連結';
    const action=(text,command)=>actions.append(button(text,async()=>{
      if(command==='disconnect' && !confirm('解除後將停止同步，日曆會保留現有事件。確定解除？')) return;
      for(const b of actions.children) b.disabled=true;
      try {
        const result=await calendarRequest({action:command,owner});
        if(command==='connect') { location.assign(result.url); return; }
        paint(panel,result);
      } catch(e) { label.textContent=e.message; for(const b of actions.children) b.disabled=false; }
    }));
    if(!connected || person.last_error) action(connected?'重新授權':'連結 '+provider+' 帳號','connect');
    if(connected) { action('立即同步','sync'); action('解除連結','disconnect'); }
  }
}
async function retryPending(panel) {
  try { paint(panel,await calendarRequest({action:'retry'})); }
  catch { refreshCalendarPanel(); }
}
export function calendarReturnMessage() {
  const url=new URL(location.href), result=url.searchParams.get('calendar');
  if(!result) return '';
  url.searchParams.delete('calendar'); history.replaceState(null,'',url);
  return ({'lark-connected':'Lark 行事曆已連結','lark-error':'Lark 連結失敗，請確認應用程式已發布及權限已開通',connected:'Google 行事曆已連結',cancelled:'已取消授權',permission:'請重新授權，並勾選建立及更新專用行事曆的權限',
    expired:'授權連結已過期，請重新連結',account:'帳號與所選負責人不符，請使用該負責人的帳號',
    error:'Google 連結未完成，請再試一次'})[result]||'';
}
