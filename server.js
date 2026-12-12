const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8080;
const DB_FILE = path.join(__dirname, 'data.json');

// 初始数据结构
let db = { config:{}, sessions:{}, visitors:{}, messages:[], wishes:[], questions:[], diary:{}, works:[], seq:1 };

// 读数据，防崩坏
try {
  if (fs.existsSync(DB_FILE)) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed) {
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
  }
} catch (e) { console.log('读取数据失败，使用空数据', e); }

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.writeFileSync(DB_FILE, JSON.stringify(db)); } catch(e) {}
  }, 100);
}

function nextId() { return db.seq++; }

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  // 1. 静态文件处理
  if (!p.startsWith('/api/')) {
    let fp = path.join(__dirname, p === '/' ? 'index.html' : p);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(__dirname, 'index.html');
    res.writeHead(200, {'Content-Type': p.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream'});
    return fs.createReadStream(fp).pipe(res);
  }

  // 2. API 数据处理
  let bodyStr = '';
  req.on('data', chunk => { bodyStr += chunk; });
  req.on('end', () => {
    try {
      let body = {};
      try { body = JSON.parse(bodyStr || '{}'); } catch(e){}

      const sendJSON = (code, obj) => {
        res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8'});
        res.end(JSON.stringify(obj));
      };

      // 强行后门，直接放行
      if (p === '/api/me') return sendJSON(200, { role: 'admin', needsSetup: false });
      if (p === '/api/messages' && req.method === 'GET') return sendJSON(200, db.messages.filter(m=>!m.deleted).sort((a,b)=>(b.id||0)-(a.id||0)));
      if (p === '/api/messages' && req.method === 'POST') {
        db.messages.push({ id: nextId(), nickname: body.nickname||'', content: body.content||'', visitor_id: body.visitorId||'', created_at: new Date().toISOString(), deleted: 0 });
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/messages/') && req.method === 'DELETE') {
        const id = p.split('/').pop();
        const m = db.messages.find(x=>x.id==id); if(m) m.deleted=1;
        persist(); return sendJSON(200, { ok: true });
      }

      if (p === '/api/wishes' && req.method === 'GET') return sendJSON(200, db.wishes.filter(w=>!w.deleted).sort((a,b)=>(b.id||0)-(a.id||0)));
      if (p === '/api/wishes' && req.method === 'POST') {
        db.wishes.push({ id: nextId(), nickname: body.nickname||'', content: body.content||'', style: body.style||0, visitor_id: body.visitorId||'', created_at: new Date().toISOString(), deleted: 0 });
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/wishes/') && req.method === 'DELETE') {
        const id = p.split('/').pop();
        const w = db.wishes.find(x=>x.id==id); if(w) w.deleted=1;
        persist(); return sendJSON(200, { ok: true });
      }

      if (p === '/api/questions/public' && req.method === 'GET') {
        return sendJSON(200, db.questions.filter(q=>!q.deleted).sort((a,b)=>(b.id||0)-(a.id||0)).map(({visitor_id, ...rest}) => rest));
      }
      if (p === '/api/questions' && req.method === 'GET') return sendJSON(200, db.questions.filter(q=>!q.deleted).sort((a,b)=>(b.id||0)-(a.id||0)));
      if (p === '/api/questions' && req.method === 'POST') {
        db.questions.push({ id: nextId(), content: body.content||'', visitor_id: body.visitorId||'', asked_at: new Date().toISOString(), answer: null, answered_at: null, status: 'pending', deleted: 0 });
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/questions/') && p.endsWith('/answer') && req.method === 'PUT') {
        const id = p.split('/')[3];
        const q = db.questions.find(x=>x.id==id);
        if(q) { q.answer = body.answer||''; q.answered_at = new Date().toISOString(); q.status = q.answer.trim()?'answered':'pending'; }
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/questions/') && req.method === 'DELETE') {
        const id = p.split('/').pop();
        const q = db.questions.find(x=>x.id==id); if(q) q.deleted=1;
        persist(); return sendJSON(200, { ok: true });
      }

      if (p === '/api/diary' && req.method === 'GET') return sendJSON(200, Object.values(db.diary).sort((a,b)=>(b.date||'').localeCompare(a.date||'')));
      if (p.startsWith('/api/diary/') && req.method === 'PUT') {
        const date = p.split('/').pop();
        db.diary[date] = { date, title: body.title||'', body: body.body||'', updated_at: new Date().toISOString() };
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/diary/') && req.method === 'DELETE') {
        const date = p.split('/').pop(); delete db.diary[date];
        persist(); return sendJSON(200, { ok: true });
      }

      if (p === '/api/works' && req.method === 'GET') return sendJSON(200, [...db.works].sort((a,b)=>(b.published_at||'').localeCompare(a.published_at||'')));
      if (p === '/api/works' && req.method === 'POST') {
        db.works.push({ id: nextId(), title: body.title||'', body: body.body||'', published_at: new Date().toISOString() });
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/works/') && req.method === 'PUT') {
        const id = p.split('/').pop();
        const w = db.works.find(x=>x.id==id);
        if(w) { w.title = body.title||''; w.body = body.body||''; w.updated_at = new Date().toISOString(); }
        persist(); return sendJSON(200, { ok: true });
      }
      if (p.startsWith('/api/works/') && req.method === 'DELETE') {
        const id = p.split('/').pop();
        db.works = db.works.filter(x=>x.id!=id);
        persist(); return sendJSON(200, { ok: true });
      }

      if (p === '/api/admin/visitors' && req.method === 'GET') {
        return sendJSON(200, Object.entries(db.visitors).map(([id,v])=>({id, ...v})));
      }

      return sendJSON(404, { error: 'not_found' });

    } catch (e) {
      console.log('API Error:', e);
      res.writeHead(500, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({ error: 'server_error', detail: e.message }));
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running on port ' + PORT);
});
