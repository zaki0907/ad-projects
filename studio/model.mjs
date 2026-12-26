export const clone=x=>JSON.parse(JSON.stringify(x));
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const addDays=(d,n)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
export const uid=()=>crypto.randomUUID();
export const defaults=()=>({people:[{id:'me',name:'我',week:[0,6,6,6,6,6,0],split:7000},{id:'a',name:'Le',week:[0,6,6,6,6,6,0],split:7000}],overrides:[],threshold:80,consecutive:3,horizon:30,templates:[['experience','產品體驗','me',2],['script_draft','腳本初稿','me',4],['script_final','腳本定案','me',2],['shoot','拍攝','a',6],['acopy','A-co 交件','a',4],['bcopy','B-co 交件','a',3],['copy','文案','me',1],['release','上線','me',1]].map(([key,name,owner,hours])=>({key,name,owner,hours,active:true}))});
export function migrate(raw){
 if(!Array.isArray(raw))throw Error('原始資料必須是案件陣列');
 const settings=defaults();const legacy={copy:'文案（原有）',photo_acopy:'照片 A-Copy',photo_bcopy:'照片 B-Copy',photo_delivery:'照片交檔'};
 return {version:2,settings,projects:raw.map(p=>({...clone(p),tasks:[...settings.templates,...Object.keys(p.milestones||{}).filter(k=>!settings.templates.some(t=>t.key===k)).map(key=>({key,name:legacy[key]||key,owner:'a'}))].map(t=>{const m=p.milestones?.[t.key]||{};return {id:String(p.id)+':'+t.key,key:t.key,name:t.name,owner:t.owner,due:m.date||'',status:typeof m.checked==='boolean'?(m.checked?'done':'todo'):(m.status==='done'?'done':m.status==='in-progress'?'doing':'todo'),completionNeedsReview:typeof m.checked!=='boolean'&&m.status==='done',hours:null,allocations:[],legacyStatus:m.status||null}}),split:{me:null,a:null},cost:0,payments:[{id:String(p.id)+':payment',label:'原有款項',amount:Number(p.fee)||0,expected:p.payStatus==='received'?'':p.payDate||'',actual:p.payStatus==='received'?p.payDate||'':'',received:p.payStatus==='received'}],migrationReview:true})),audit:[],sync:{lastExport:null}};
}
export function makeProject(s){return {id:uid(),name:'',client:'',contact:'',notes:'',status:'ongoing',fee:0,cost:0,split:Object.fromEntries(s.people.map(p=>[p.id,p.split])),tasks:s.templates.filter(t=>t.active).map(t=>({id:uid(),key:t.key,name:t.name,owner:t.owner,hours:t.hours,due:'',status:'todo',allocations:[]})),payments:[],created:today()};}
export function capacity(s,person,date){const override=s.overrides.find(o=>o.person===person&&o.date===date);return override?Number(override.hours):Number(s.people.find(p=>p.id===person)?.week[new Date(date+'T12:00:00Z').getUTCDay()]||0)}
export function dayLoad(state,person,date){const items=[];for(const p of state.projects){if(p.status==='completed')continue;for(const t of p.tasks){if(t.status==='done'||t.owner!==person)continue;for(const a of t.allocations||[])if(a.date===date&&Number(a.hours)>0)items.push({project:p,task:t,hours:Number(a.hours)})}}const hours=items.reduce((s,i)=>s+i.hours,0),cap=capacity(state.settings,person,date);return {date,hours,cap,percent:cap?hours/cap*100:hours?Infinity:0,items};}
export function warnings(state,start=today()){const result=[];for(const person of state.settings.people){let run=[];const flush=()=>{if(run.length>=state.settings.consecutive)result.push({person:person.id,days:[...run]});run=[]};for(let i=0;i<state.settings.horizon;i++){const d=dayLoad(state,person.id,addDays(start,i));if(d.percent>state.settings.threshold)run.push(d);else flush()}flush()}return result;}
export const paymentCategory=(project,payment,type='production')=>payment.received?'received':type==='license'||['invoicing','completed'].includes(project.status)?'pending':'forecast';
export function finance(state,from,to,basis,source='all',period='range',projectStatus='all'){
 const rows=[];let missingDates=0;
 const add=(project,payment,type,contract)=>{
  if(paymentCategory(project,payment,type)==='forecast')return;
  if(projectStatus!=='all'&&project.status!==projectStatus)return;
  if(period!=='all'&&basis==='actual'&&!payment.received)return;
  const date=basis==='actual'?payment.actual:basis==='expected'?payment.expected:payment.received?payment.actual:payment.expected;
  if(!date)missingDates++;
  if(period==='all'||date&&date>=from&&date<=to)rows.push({project,payment,date,type,contract,category:paymentCategory(project,payment,type)});
 };
 if(source!=='license')for(const p of state.projects)for(const payment of p.payments||[])add(p,payment,'production');
 if(source!=='production')for(const payment of state.licensePayments||[]){const contract=(state.licenses||[]).find(c=>c.id===payment.contractId),p=state.projects.find(p=>p.id===contract?.projectId);if(p)add(p,payment,'license',contract)}
 rows.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'));
 return {rows,missingDates,total:rows.reduce((s,r)=>s+Number(r.payment.amount),0),received:rows.filter(r=>r.payment.received).reduce((s,r)=>s+Number(r.payment.amount),0),pending:rows.filter(r=>r.category==='pending').reduce((s,r)=>s+Number(r.payment.amount),0),forecast:rows.filter(r=>r.category==='forecast').reduce((s,r)=>s+Number(r.payment.amount),0)};
}

export function reminders(state){return state.projects.filter(p=>p.status!=='completed').flatMap(p=>p.tasks.filter(t=>t.owner==='a'&&t.status!=='done'&&t.due).map(t=>({id:t.id,title:p.name+'｜'+t.name,due:t.due,notes:'AD Studio 任務 ID: '+t.id,completed:false})));}
export function validate(s){if(s.version!==2||!Array.isArray(s.projects)||!s.settings||!Array.isArray(s.settings.people)||s.settings.people.length!==2||!Array.isArray(s.settings.templates)||!Array.isArray(s.settings.overrides)||!Array.isArray(s.audit)||!s.sync)throw Error('不是有效的 Studio 備份');const num=(x)=>typeof x==='number'&&Number.isFinite(x)&&x>=0;const date=x=>x===''||(/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x);if(!num(s.settings.threshold)||s.settings.threshold>100||!Number.isInteger(s.settings.consecutive)||s.settings.consecutive<1||s.settings.consecutive>30||!Number.isInteger(s.settings.horizon)||s.settings.horizon<s.settings.consecutive||s.settings.horizon>365)throw Error('預警設定範圍不正確');if(new Set(s.projects.map(p=>p.id)).size!==s.projects.length)throw Error('專案 ID 重複');for(const p of s.settings.people)if(!['me','a'].includes(p.id)||!p.name?.trim()||!num(p.split)||p.week.length!==7||p.week.some(x=>!num(x)||x>24))throw Error('每日工時需介於 0–24');if(new Set(s.settings.people.map(p=>p.id)).size!==2)throw Error('人員 ID 重複');for(const o of s.settings.overrides)if(!['me','a'].includes(o.person)||!o.date||!date(o.date)||!num(o.hours)||o.hours>24)throw Error('單日工時設定無效');for(const t of s.settings.templates)if(!t.name?.trim()||!['me','a'].includes(t.owner)||!num(t.hours))throw Error('流程設定無效');for(const p of s.projects){if(typeof p.name!=='string'||!p.name.trim()||!num(p.fee)||!num(p.cost)||!Array.isArray(p.tasks)||!Array.isArray(p.payments)||!p.split)throw Error('案件欄位不完整');for(const x of Object.values(p.split))if(x!==null&&!num(x))throw Error('分配金額無效');for(const t of p.tasks){if(!t.name?.trim()||!['me','a'].includes(t.owner)||!['todo','doing','waiting','done'].includes(t.status)||!date(t.due)||t.hours!==null&&!num(t.hours)||!Array.isArray(t.allocations))throw Error('任務資料無效');for(const a of t.allocations)if(!a.date||!date(a.date)||!num(a.hours)||a.hours>24)throw Error('工作安排無效');if(t.hours!==null&&t.allocations.reduce((n,a)=>n+a.hours,0)>t.hours+0.001)throw Error(t.name+' 的安排工時超過預估，請調整預估或安排');}for(const r of p.payments)if(!num(r.amount)||!date(r.expected)||!date(r.actual))throw Error('收款資料無效');}validateLicenses(s);validateVendors(s);return true;}

// Licensing is separate from production fees. Every monthly record belongs to me.
export const monthShift=(month,n)=>{const d=new Date(month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7)};
export function licenseStatus(r,now=today()){return r.received?'已入帳':r.expected&&r.expected<now?'逾期待收':r.signedDate?'待匯款':'待簽勞報單'}
export function generateLicenseMonths(state,contract,through){
 const out=clone(state.licensePayments||[]);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(through))throw Error('請指定產生至哪個月份');
 const start=contract.start.slice(0,7),end=contract.end?contract.end.slice(0,7):through,limit=end<through?end:through;
 if(contract.status==='ended')return out;
 if(limit<start)throw Error('產生月份不可早於授權開始月份');
 let m=start,steps=0;while(m<=limit){if(++steps>120)throw Error('一次最多產生 120 個月，請縮短期間');if(!out.some(r=>r.contractId===contract.id&&r.month===m)){const rate=[...contract.rates].filter(r=>r.from<=m).sort((a,b)=>b.from.localeCompare(a.from))[0];if(!rate)throw Error('缺少該月份的授權費設定');const payMonth=monthShift(m,contract.paymentOffset),last=new Date(Number(payMonth.slice(0,4)),Number(payMonth.slice(5)),0).getDate(),expected=contract.payDay?payMonth+'-'+String(Math.min(contract.payDay,last)).padStart(2,'0'):'';out.push({id:contract.id+':'+m,contractId:contract.id,month:m,label:m+' 授權費',amount:rate.amount,expected,signedDate:'',actual:'',received:false,owner:'me',notes:''})}m=monthShift(m,1)}return out;
}
export function validateLicenses(s){
 const date=x=>typeof x==='string'&&(x===''||/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x),month=x=>/^\d{4}-(0[1-9]|1[0-2])$/.test(x),amount=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
 if(s.licenses!==undefined&&!Array.isArray(s.licenses)||s.licensePayments!==undefined&&!Array.isArray(s.licensePayments))throw Error('授權資料格式錯誤');const contracts=s.licenses||[],records=s.licensePayments||[];
 if(new Set(contracts.map(c=>c.id)).size!==contracts.length)throw Error('授權 ID 重複');
 for(const c of contracts){if(!c.id||!s.projects.some(p=>p.id===c.projectId)||!c.title?.trim()||!c.start||!date(c.start)||!date(c.end)||c.end&&c.end<c.start||!['active','ended'].includes(c.status)||c.status==='ended'&&!c.end||!Number.isInteger(c.paymentOffset)||c.paymentOffset<0||c.paymentOffset>12||c.payDay!==null&&(!Number.isInteger(c.payDay)||c.payDay<1||c.payDay>31)||!Array.isArray(c.rates)||!c.rates.length)throw Error('授權合約欄位不完整或日期無效');for(const r of c.rates)if(!month(r.from)||!amount(r.amount))throw Error('授權費率無效');if(new Set(c.rates.map(r=>r.from)).size!==c.rates.length)throw Error('調價月份重複');}
 if(new Set(records.map(r=>r.id)).size!==records.length||new Set(records.map(r=>r.contractId+':'+r.month)).size!==records.length)throw Error('每份授權每月只能有一筆款項');
 for(const r of records){const c=contracts.find(c=>c.id===r.contractId);if(!c||!month(r.month)||!amount(r.amount)||!date(r.expected)||!date(r.actual)||!date(r.signedDate)||typeof r.received!=='boolean'||r.received&&!r.actual||!r.received&&r.actual||r.actual&&r.signedDate&&r.actual<r.signedDate||r.owner!=='me')throw Error('授權收款日期、金額或歸屬無效');}return true;
}

// Closing a project marks its unpaid, never hand-edited payments as received on the closing date.
// Hand-edited payments (manual) are left alone. Reopening only reverts the automatic receipts.
export function applyStatusChange(project,next,date=today()){
 const prev=project.status,changed=[];
 if(prev===next)return changed;
 project.status=next;
 if(next==='completed'){
  project.completedAt=date;
  for(const pay of project.payments||[])if(!pay.received&&!pay.manual){pay.received=true;pay.actual=date;pay.auto=true;changed.push(pay)}
 }else if(prev==='completed'){
  delete project.completedAt;
  for(const pay of project.payments||[])if(pay.auto&&!pay.manual){pay.received=false;pay.actual='';pay.auto=false;changed.push(pay)}
 }
 return changed;
}
// Migrated projects without any split default to an even split of fee minus external cost.
export function defaultLegacySplits(state){
 let n=0;
 for(const p of state.projects)if(p.migrationReview&&p.split?.me===null&&p.split?.a===null){const half=Math.max(0,(Number(p.fee)||0)-(Number(p.cost)||0))/2;p.split={me:half,a:half};p.splitDefaulted=true;n++}
 return n;
}
// Per-person income. A production payment is shared in proportion to the project's split
// (share = amount × split ÷ fee); whatever remains belongs to the studio (cost and retained).
// License income belongs entirely to "me".
export function paymentShares(project,payment,type='production'){
 const amount=Number(payment.amount)||0;
 if(type==='license')return {me:amount,a:0,studio:0};
 const fee=Number(project.fee)||0,part=x=>x===null||x===undefined||!fee?null:Math.round(amount*x/fee);
 const me=part(project.split?.me),a=part(project.split?.a);
 if(me===null&&a===null)return null;
 return {me,a,studio:me===null||a===null?null:amount-me-a};
}
// `people` limits the analysis to the people the viewer may see; other shares are skipped.
export function personIncome(rows,people=['me','a']){
 const blank=()=>({received:0,pending:0,auto:0,byMonth:{},byClient:{}}),out={me:blank(),a:blank(),studio:blank(),unknown:0};
 const keys=people.length===2?['me','a','studio']:people;
 for(const r of rows){
  const sh=paymentShares(r.project,r.payment,r.type);
  if(!sh||people.some(k=>sh[k]===null)){out.unknown++;if(!sh)continue}
  for(const k of keys){
   const v=sh[k],o=out[k];if(!v)continue;
   if(r.payment.received){o.received+=v;if(r.payment.auto&&!r.payment.manual)o.auto+=v;const m=(r.payment.actual||'').slice(0,7);if(m)o.byMonth[m]=(o.byMonth[m]||0)+v;const c=r.project.vendorName||r.project.client||'未填客戶';o.byClient[c]=(o.byClient[c]||0)+v}
   else o.pending+=v;
  }
 }
 return out;
}

// Vendors (發案廠商). Built once from the existing project client text; the original text is kept.
export const vendorKey=n=>String(n||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ').replace(/(股份有限公司|有限公司|公司)$/,'').trim();
export function planVendorImport(state){
 const vendors=clone(state.vendors||[]),links={};let created=0;
 const nextId=()=>'v'+(Math.max(0,...vendors.map(v=>Number(String(v.id).slice(1))||0))+1);
 for(const p of state.projects){
  if(p.vendorId&&vendors.some(v=>v.id===p.vendorId))continue;
  const raw=String(p.client||'').trim(),key=vendorKey(raw);if(!key)continue;
  let v=vendors.find(v=>vendorKey(v.name)===key||v.aliases.some(a=>vendorKey(a)===key));
  if(!v){v={id:nextId(),name:raw,aliases:[],contact:p.contact||'',notes:''};vendors.push(v);created++}
  if(raw!==v.name&&!v.aliases.includes(raw))v.aliases.push(raw);
  links[p.id]=v.id;
 }
 return {vendors,links,created,unlinked:state.projects.filter(p=>!p.vendorId&&!vendorKey(p.client)).length};
}
export function applyVendorImport(state,plan=planVendorImport(state)){state.vendors=plan.vendors;for(const p of state.projects)if(plan.links[p.id]!==undefined)p.vendorId=plan.links[p.id];return state}
export function linkVendor(state,project){
 if(!state.vendors)return;const raw=String(project.client||'').trim(),key=vendorKey(raw);
 if(!key){delete project.vendorId;return}
 const current=state.vendors.find(v=>v.id===project.vendorId);if(current&&(vendorKey(current.name)===key||current.aliases.some(a=>vendorKey(a)===key)))return;
 const plan=planVendorImport({vendors:state.vendors,projects:[{...project,vendorId:undefined}]});state.vendors=plan.vendors;project.vendorId=plan.links[project.id];
}
export function mergeVendors(state,fromId,intoId){
 const from=state.vendors.find(v=>v.id===fromId),into=state.vendors.find(v=>v.id===intoId);if(!from||!into||from===into)throw Error('找不到要合併的廠商');
 for(const p of state.projects)if(p.vendorId===from.id)p.vendorId=into.id;
 into.aliases=[...new Set([...into.aliases,from.name,...from.aliases])].filter(a=>a!==into.name);into.contact||=from.contact;into.notes||=from.notes;
 state.vendors=state.vendors.filter(v=>v!==from);return state;
}
export function vendorSuggestions(state){const out=[],vs=state.vendors||[];for(let i=0;i<vs.length;i++)for(let j=i+1;j<vs.length;j++){const a=vendorKey(vs[i].name),b=vendorKey(vs[j].name);if(a.length>1&&b.length>1&&(a.includes(b)||b.includes(a)))out.push([vs[i],vs[j]])}return out}
// Best available date for a project: created, closed, earliest task, then earliest payment date.
export const projectDate=p=>p.created||p.completedAt||(p.tasks||[]).map(t=>t.due).filter(Boolean).sort()[0]||(p.payments||[]).flatMap(x=>[x.actual,x.expected]).filter(Boolean).sort()[0]||'';
export function vendorStats(state,year='all'){
 return (state.vendors||[]).map(v=>{const ps=state.projects.filter(p=>p.vendorId===v.id&&(year==='all'||projectDate(p).startsWith(year)));return {vendor:v,projects:ps,count:ps.length,amount:ps.reduce((n,p)=>n+(Number(p.fee)||0),0),last:ps.map(projectDate).filter(Boolean).sort().pop()||''}});
}
export function validateVendors(s){
 if(s.vendors===undefined)return true;
 if(!Array.isArray(s.vendors))throw Error('廠商資料格式錯誤');
 if(new Set(s.vendors.map(v=>v.id)).size!==s.vendors.length)throw Error('廠商 ID 重複');
 for(const v of s.vendors)if(!v.id||typeof v.name!=='string'||!v.name.trim()||!Array.isArray(v.aliases)||typeof (v.contact??'')!=='string'||typeof (v.notes??'')!=='string')throw Error('廠商資料不完整');
 for(const p of s.projects)if(p.vendorId!==undefined&&!s.vendors.some(v=>v.id===p.vendorId))throw Error('專案連結到不存在的廠商');
 return true;
}

// Year-end review (年度統整), shown from 31 December. Income ("實收") counts only payments actually
// received inside the year, by received date, so a project opened in 2026 and paid in 2027 counts in 2027.
// A project belongs to the year it was opened (projectDate). "signed" is every project opened that year
// except those still waiting for confirmation (pending). Hours are the work scheduled on days in the year;
// a task without any schedule counts its estimate when it is due in the year. "Not yet received" is as of 31 December.
// `people` limits the per-person shares to the people the viewer may see; the others are reported as null.
export const reviewYear=(date=today(),first=2026)=>{const y=Number(date.slice(0,4)),r=date>=y+'-12-31'?y:y-1;return r>=first?r:null};
export function yearReview(state,year,people=['me','a']){
 const y=String(year),from=y+'-01-01',to=y+'-12-31',inYear=d=>!!d&&d>=from&&d<=to,num=x=>Number(x)||0;
 const rows=finance(state,from,to,'actual','all').rows,amount=r=>num(r.payment.amount),total=rs=>rs.reduce((n,r)=>n+amount(r),0);
 const production=rows.filter(r=>r.type==='production'),paidIds=new Set(production.map(r=>r.project.id));
 const received=total(rows),license=total(rows.filter(r=>r.type==='license'));
 const months=Array.from({length:12},(_,i)=>{const m=y+'-'+String(i+1).padStart(2,'0'),rs=rows.filter(r=>r.date.startsWith(m));return {month:i+1,amount:total(rs),projects:new Set(rs.map(r=>r.project.id)).size}});
 const paidByYearEnd=p=>(p.payments||[]).filter(x=>x.received&&x.actual&&x.actual<=to).reduce((n,x)=>n+num(x.amount),0);
 const closedOn=p=>p.completedAt||(p.payments||[]).map(x=>x.actual).filter(Boolean).sort().pop()||'';
 const closed=state.projects.filter(p=>p.status==='completed'&&inYear(closedOn(p)));
 const opened=state.projects.filter(p=>inYear(projectDate(p))),signed=opened.filter(p=>p.status!=='pending');
 const signedTotal=signed.reduce((n,p)=>n+num(p.fee),0),signedUnpaid=signed.reduce((n,p)=>n+Math.max(0,num(p.fee)-paidByYearEnd(p)),0);
 // Money still owed on invoiced or closed projects: their unpaid instalments, or the whole fee while an invoiced project has none yet.
 const owed=p=>(p.payments||[]).length?p.payments.filter(x=>!x.received).reduce((n,x)=>n+num(x.amount),0):p.status==='invoicing'?num(p.fee):0;
 const billing=state.projects.filter(p=>['invoicing','completed'].includes(p.status)).reduce((n,p)=>n+owed(p),0);
 const hours={me:0,a:0};
 for(const p of state.projects){if(p.status==='pending')continue;for(const t of p.tasks||[]){if(!(t.owner in hours))continue;const al=t.allocations||[];if(al.length)hours[t.owner]+=al.filter(a=>inYear(a.date)).reduce((n,a)=>n+num(a.hours),0);else if(t.hours!==null&&t.hours!==undefined&&inYear(t.due))hours[t.owner]+=num(t.hours)}}
 const inc=personIncome(rows,people),share=k=>people.includes(k)?inc[k].received:null;
 const byVendor=new Map();
 for(const r of production){const v=(state.vendors||[]).find(v=>v.id===r.project.vendorId),name=v?.name||String(r.project.client||'').trim()||'未填客戶',k=v?'v:'+v.id:'c:'+name,o=byVendor.get(k)||{name,amount:0,ids:new Set()};o.amount+=amount(r);o.ids.add(r.project.id);byVendor.set(k,o)}
 const vendors=[...byVendor.values()].map(o=>({name:o.name,amount:o.amount,count:o.ids.size})).sort((a,b)=>b.amount-a.amount||a.name.localeCompare(b.name)).slice(0,5);
 const order={invoicing:0,ongoing:1,pending:2},vendorName=p=>(state.vendors||[]).find(v=>v.id===p.vendorId)?.name||String(p.client||'').trim();
 const carry=state.projects.filter(p=>p.status!=='completed').map(p=>({id:p.id,name:p.name,client:vendorName(p),status:p.status,fee:num(p.fee)})).sort((a,b)=>(order[a.status]??3)-(order[b.status]??3)||a.name.localeCompare(b.name));
 return {year:Number(y),received,license,months,closed:closed.length,opened:opened.length,pendingOpened:opened.length-signed.length,signedTotal,signedUnpaid,
  average:paidIds.size?Math.round((received-license)/paidIds.size):0,billing,hours,hoursTotal:hours.me+hours.a,
  shares:{me:share('me'),a:share('a'),studio:people.length===2?inc.studio.received:null},unassigned:inc.unknown,vendors,carry};
}
