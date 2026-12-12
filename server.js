// 我的私人互动空间 — 后端
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, 'data.json');
const emptyDB = () => ({ config:{}, sessions:{}, visitors:{}, messages:[], wishes:[], questions:[], diary:{}, works:[], seq:1 });
let db = emptyDB();

try { 
  const raw = fs.readFileSync(DB_FILE,'utf8');
  if (raw) {
    const parsed = JSON.parse(raw);
    if (parsed) {
      // 暴力防崩机制：逐个字段校验，哪怕之前的数据是 null 也会被强行修复
      db.config = parsed.config || {};
      db.sessions = parsed.sessions || {};
      db.visitors = parsed.visitors || {};
      db.messages = Array.isArray(parsed.messages) ? parsed.messages : [];
      db.wishes = Array.isArray(parsed.wishes) ? parsed.wishes : [];
      db.questions = Array.isArray(parsed.questions) ? parsed.questions : [];
      db.diary = parsed.diary || {};
      db.works = Array.isArray(parsed.works) ? parsed.works : [];
      db.seq = parsed.seq || 1;
    }
  }
} catch(_) {}

let saveTimer=null;
function persist(){ if(saveTimer) return; saveTimer=setTimeout(()=>{ saveTimer=null;
  try {
    const tmp=DB_FILE+'.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, DB_FILE); 
  } catch(e) { console.error('Save failed:', e.message); }
},50); }
function nextId(){ return db.seq++; }

// ---------- helpers ----------
function hashPw(pw){ const salt=crypto.randomBytes(16).toString('hex');
  return salt+':'+crypto.scryptSync(String(pw),salt,64).toString('hex'); }
function checkPw(pw,stored){ if(!stored) return false;
  const p=stored.split(':'); const h=crypto.scryptSync(String(pw),p[0],64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(p[1],'hex'),Buffer.from(h,'hex')); }
function uaSummary(ua){ if(!ua) return '';
  const b=/Edg\//.test(ua)?'Edge':/Chrome\//.test(ua)?'Chrome':/Safari\//.test(ua)?'Safari':/Firefox\//.test(ua)?'Firefox':'Other';
  const m=ua.match(/\(([^)]+)\)/); const os=m?(m[1].split(';')[0]||'').trim().slice(0,40):'';
  return `${b} / ${os}`.slice(0,80); }
function now(){ return new Date().toISOString(); }
function send(res,code,obj,headers={}){ const body=JSON.stringify(obj);
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),...headers}); res.end(body); }
function readBody(req){ return new Promise(r=>{ let d=''; req.on('data',c=>{ d+=c; if(d.length>262144){req.destroy();r({});} }); req.on('end',()=>{ try{r(JSON.parse(d||'{}'))}catch(_){r({})} }); }); }
function cookieVal(req,name){ const m=(req.headers.cookie||'').match(new RegExp('(?:^|; )'+name+'=([a-f0-9]{64})')); return m?m[1]:null; }
function sessionOf(req){ const t=cookieVal(req,'ps_sess'); return t&&db.sessions[t] ? {token:t, ...db.sessions[t]} : null; }

// ---------- static ----------
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
function serveStatic(res,urlPath){
  let fp = path.normalize(path.join(__dirname, urlPath==='/'?'index.html':urlPath));
  if(!fs.existsSync(fp)||fs.statSync(fp).isDirectory()) fp=path.join(__dirname, 'index.html');
  res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'application/octet-stream','Cache-Control': fp.endsWith('index.html')?'no-cache':'public, max-age=3600'});
  fs.createReadStream(fp).pipe(res);
}

// ---------- router ----------
const routes = [];
const route=(method, pattern, handler)=>{ const keys=[]; const rx=new RegExp('^'+pattern.replace(/:(\w+)/g,(_,k)=>{keys.push(k);return '([^/]+)'})+'$');
  routes.push({method,rx,keys,handler}); };
const requireAdmin=(req,res)=>{ const s=sessionOf(req); if(!s||s.role!=='admin'){send(res,403,{error:'forbidden'});return null;} return s; };
const requireGuest=(req,res)=>{ const s=sessionOf(req); if(!s||s.role!=='guest'){send(res,403,{error:'forbidden'});return null;} return s; };

// setup & auth
route('GET','/api/setup',(req,res)=> send(res,200,{needsSetup:!db.config.admin_hash}));
route('POST','/api/setup',(req,res)=>{ if(db.config.admin_hash) return send(res,400,{error:'already_initialized'});
  const {adminPassword,guestPassword}=req.body||{};
  if(!adminPassword||String(adminPassword).length<6) return send(res,400,{error:'admin_password_min_6'});
  if(!guestPassword||String(guestPassword).length<4) return send(res,400,{error:'guest_password_min_4'});
  db.config.admin_hash=hashPw(adminPassword); db.config.guest_hash=hashPw(guestPassword); persist(); send(res,200,{ok:true}); });
route('POST','/api/login',(req,res)=>{ const {role,password}=req.body||{};
  const key=role==='admin'?'admin_hash':role==='guest'?'guest_hash':null;
  if(!key) return send(res,400,{error:'bad_role'});
  if(!checkPw(password,db.config[key])) return send(res,401,{error:'wrong_password'});
  const token=crypto.randomBytes(32).toString('hex'); db.sessions[token]={role,created_at:now()}; persist();
  res.setHeader('Set-Cookie',`ps_sess=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}`);
  send(res,200,{ok:true,role}); });
route('POST','/api/logout',(req,res)=>{ const t=cookieVal(req,'ps_sess'); if(t) delete db.sessions[t]; persist();
  res.setHeader('Set-Cookie','ps_sess=; HttpOnly; Path=/; Max-Age=0'); send(res,200,{ok:true}); });
route('GET','/api/me',(req,res)=>{ const s=sessionOf(req); send(res,200,{role:s?s.role:null,needsSetup:!db.config.admin_hash}); });

// visitors
route('POST','/api/visitors/track',(req,res)=>{ if(!requireGuest(req,res))return;
  const id=String(req.body?.visitorId||'').slice(0,64); if(!id) return send(res,400,{error:'missing_visitor_id'});
  const t=now(), ua=uaSummary(req.headers['user-agent']);
  const v=db.visitors[id]; if(v){ v.last_seen=t; if(ua) v.ua=ua; } else db.visitors[id]={first_seen:t,last_seen:t,ua};
  persist(); send(res,200,{ok:true}); });

// messages
route('POST','/api/messages',(req,res)=>{ if(!requireGuest(req,res))return;
  const {nickname,content,visitorId}=req.body||{};
  if(!content||!String(content).trim()) return send(res,400,{error:'empty'});
  db.messages.push({id:nextId(),nickname:String(nickname||'').slice(0,30),content:String(content).slice(0,2000),visitor_id:String(visitorId||'').slice(0,64),created_at:now(),deleted:0}); persist(); send(res,200,{ok:true}); });
route('GET','/api/messages',(req,res)=>{ if(!requireAdmin(req,res))return;
  send(res,200,db.messages.filter(m=>!m.deleted).sort((a,b)=>b.id-a.id).slice(0,500)); });
route('DELETE','/api/messages/:id',(req,res)=>{ if(!requireAdmin(req,res))return;
  const m=db.messages.find(x=>x.id==req.params.id); if(m)m.deleted=1; persist(); send(res,200,{ok:true}); });

// wishes
route('POST','/api/wishes',(req,res)=>{ if(!requireGuest(req,res))return;
  const {nickname,content,style,visitorId}=req.body||{};
  if(!content||!String(content).trim()) return send(res,400,{error:'empty'});
  const st=Math.min(Math.max(parseInt(style)||0,0),3);
  db.wishes.push({id:nextId(),nickname:String(nickname||'').slice(0,30),content:String(content).slice(0,500),style:st,visitor_id:String(visitorId||'').slice(0,64),created_at:now(),deleted:0}); persist(); send(res,200,{ok:true}); });
route('GET','/api/wishes',(req,res)=> send(res,200,db.wishes.filter(w=>!w.deleted).sort((a,b)=>b.id-a.id).slice(0,300).map(({visitor_id,...rest})=>rest)));
route('DELETE','/api/wishes/:id',(req,res)=>{ if(!requireAdmin(req,res))return;
  const w=db.wishes.find(x=>x.id==req.params.id); if(w)w.deleted=1; persist(); send(res,200,{ok:true}); });

// questions
route('POST','/api/questions',(req,res)=>{ if(!requireGuest(req,res))return;
  const {content,visitorId}=req.body||{};
  if(!content||!String(content).trim()) return send(res,400,{error:'empty'});
  db.questions.push({id:nextId(),content:String(content).slice(0,2000),visitor_id:String(visitorId||'').slice(0,64),asked_at:now(),answer:null,answered_at:null,status:'pending',deleted:0}); persist(); send(res,200,{ok:true}); });
route('GET','/api/questions/public',(req,res)=> send(res,200,
  db.questions.filter(q=>!q.deleted).sort((a,b)=>b.id-a.id).slice(0,300)
    .map(({visitor_id,answer,...q})=>({...q,answer})) ));
route('GET','/api/questions',(req,res)=>{ if(!requireAdmin(req,res))return;
  send(res,200,db.questions.filter(q=>!q.deleted).sort((a,b)=>b.id-a.id).slice(0,500).map(q=>{
    const v=db.visitors[q.visitor_id];
    return {...q, first_seen:v?v.first_seen:null, ua:v?v.ua:null}; })); });
route('PUT','/api/questions/:id/answer',(req,res)=>{ if(!requireAdmin(req,res))return;
  const q=db.questions.find(x=>x.id==req.params.id); if(!q) return send(res,404,{error:'not_found'});
  const a=req.body?.answer; if(a===undefined) return send(res,400,{error:'empty'});
  q.answer=String(a).slice(0,4000); q.answered_at=now(); q.status=(q.answer&&q.answer.trim())?'answered':'pending'; persist(); send(res,200,{ok:true}); });
route('DELETE','/api/questions/:id',(req,res)=>{ if(!requireAdmin(req,res))return;
  const q=db.questions.find(x=>x.id==req.params.id); if(q)q.deleted=1; persist(); send(res,200,{ok:true}); });

// diary
route('GET','/api/diary',(req,res)=> send(res,200,Object.values(db.diary).sort((a,b)=>b.date.localeCompare(a.date))));
route('PUT','/api/diary/:date',(req,res)=>{ if(!requireAdmin(req,res))return;
  const date=req.params.date; if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res,400,{error:'bad_date'});
  const {title,body}=req.body||{}; if(!body||!String(body).trim()) return send(res,400,{error:'empty'});
  const t=now(); db.diary[date]={date,title:String(title||'').slice(0,100),body:String(body).slice(0,20000),created_at:db.diary[date]?.created_at||t,updated_at:t}; persist(); send(res,200,{ok:true}); });
route('DELETE','/api/diary/:date',(req,res)=>{ if(!requireAdmin(req,res))return;
  delete db.diary[req.params.date]; persist(); send(res,200,{ok:true}); });

// works
route('GET','/api/works',(req,res)=> send(res,200,[...db.works].sort((a,b)=>b.published_at.localeCompare(a.published_at)||b.id-a.id)));
route('POST','/api/works',(req,res)=>{ if(!requireAdmin(req,res))return;
  const {title,body}=req.body||{}; if(!title?.trim()||!body?.trim()) return send(res,400,{error:'empty'});
  const t=now(); const w={id:nextId(),title:String(title).slice(0,200),body:String(body).slice(0,50000),published_at:t,updated_at:t};
  db.works.push(w); persist(); send(res,200,{id:w.id}); });
route('PUT','/api/works/:id',(req,res)=>{ if(!requireAdmin(req,res))return;
  const w=db.works.find(x=>x.id==req.params.id); if(!w) return send(res,404,{error:'not_found'});
  const {title,body}=req.body||{}; if(!title?.trim()||!body?.trim()) return send(res,400,{error:'empty'});
  w.title=String(title).slice(0,200); w.body=String(body).slice(0,50000); w.updated_at=now(); persist(); send(res,200,{ok:true}); });
route('DELETE','/api/works/:id',(req,res)=>{ if(!requireAdmin(req,res))return;
  db.works=db.works.filter(x=>x.id!=req.params.id); persist(); send(res,200,{ok:true}); });

// admin extras
route('GET','/api/admin/visitors',(req,res)=>{ if(!requireAdmin(req,res))return;
  send(res,200,Object.entries(db.visitors).map(([id,v])=>({id,...v})).sort((a,b)=>b.last_seen.localeCompare(a.last_seen)).slice(0,500)); });
route('POST','/api/admin/password',(req,res)=>{ if(!requireAdmin(req,res))return;
  const {role,password}=req.body||{}; if(!['admin','guest'].includes(role)) return send(res,400,{error:'bad_role'});
  if(!password||String(password).length<(role==='admin'?6:4)) return send(res,400,{error:'too_short'});
  db.config[role+'_hash']=hashPw(password); persist(); send(res,200,{ok:true}); });

// ---------- server ----------
const server = http.createServer(async (req,res)=>{
  const u = new URL(req.url,'http://x'); const p = u.pathname;
  try{
    if(!p.startsWith('/api/')) return serveStatic(res,p);
    const body = ['POST','PUT','PATCH'].includes(req.method) ? await readBody(req) : {};
    for(const r of routes){ if(r.method!==req.method) continue;
      const m = r.rx.exec(p); if(!m) continue;
      const params={}; r.keys.forEach((k,i)=>params[k]=decodeURIComponent(m[i+1]));
      return await r.handler({...req, body, params, url:u}, res); }
    send(res,404,{error:'not_found'});
  }catch(e){ console.error(e); send(res,500,{error:'server_error'}); }
});
server.listen(8080, '0.0.0.0', () => console.log('listening on 8080'));
