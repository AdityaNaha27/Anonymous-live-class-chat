// Anonymous live-class Q&A. Similar questions are grouped with a free local model (all-MiniLM-L6-v2).
// Setup:  npm install      Run:  TEACHER_PIN=yourpin node server.js   ->  http://localhost:3000
// If the model can't load, it falls back to simple keyword matching.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const TEACHER_PIN = process.env.TEACHER_PIN || 'teach123';
const THRESHOLD = Number(process.env.SIMILARITY) || 0.65;   // 0-1; raise to group less, lower to group more
const rooms = {};      // code -> { questions, clients:Set, seq, cseq, groups, mode }
const sessions = {};   // token -> { room, role, user }

const room = c => rooms[c] || (rooms[c] = { questions: [], clients: new Set(), seq: 0, cseq: 0, groups: [], mode: 'none' });

// ---------- tiny on-disk database (demo only): everything lives in data.json next to server.js ----------
const DB = path.join(__dirname, 'data.json');
function load() {
  let d; try { d = JSON.parse(fs.readFileSync(DB, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return;
    const bad = `${DB}.bad-${Date.now()}`; fs.renameSync(DB, bad);      // never overwrite data we couldn't read
    return console.log(`data.json was unreadable (${e.message}); moved it to ${path.basename(bad)} and started empty.`);
  }
  for (const [code, x] of Object.entries(d.rooms || {})) {
    const r = Object.assign(room(code), { seq: x.seq, cseq: x.cseq || 0 });
    r.questions = x.questions.map(({ replies, ...q }) => ({ ...q, voters: new Set(q.voters),
      // older files stored teacher-only "replies"; they become teacher comments
      comments: (q.comments || replies || []).map(c => ({ role: 'teacher', ...c, id: c.id || ++r.cseq, voters: new Set(c.voters || []) })) }));
  }
  for (const [token, s] of Object.entries(d.sessions || {}))
    if (rooms[s.room]) sessions[token] = { token, room: s.room, role: s.role, user: s.user, last: 0 };
}
let saveTimer = null;
function writeDb() {                          // write a temp file, then rename, so a crash never leaves half a file
  saveTimer = null;
  const out = { rooms: {}, sessions: {} };
  for (const [code, r] of Object.entries(rooms)) out.rooms[code] = { seq: r.seq, cseq: r.cseq,
    questions: r.questions.map(({ vec, voters, comments, ...q }) => ({ ...q, voters: [...voters],
      comments: comments.map(c => ({ ...c, voters: [...c.voters] })) })) };
  for (const [token, s] of Object.entries(sessions)) out.sessions[token] = { room: s.room, role: s.role, user: s.user };
  try { fs.writeFileSync(DB + '.tmp', JSON.stringify(out)); fs.renameSync(DB + '.tmp', DB); }
  catch (e) { console.log('Could not save data.json:', e.message); }
}
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(writeDb, 300); };
process.on('SIGINT', () => { if (saveTimer) { clearTimeout(saveTimer); writeDb(); } process.exit(0); });   // Ctrl+C keeps the last change
load();

// ---------- grouping similar questions ----------
const gtext = q => q.text || q.code;                          // group by the question; code-only questions use their code
const collect = (open, find) => { const by = {}; open.forEach((q, i) => (by[find(i)] = by[find(i)] || []).push(q));
  return Object.values(by).filter(g => g.length > 1)
    .map(g => ({ ids: g.map(q => q.id), summary: (g[0].text || g[0].code.split('\n')[0]).slice(0, 160) })); };
let extractorP = null, warned = false;
const getExtractor = () => extractorP || (extractorP = import('@xenova/transformers')
  .then(m => m.pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2')));   // downloads ~25 MB on first run
async function embedGroups(open) {           // open is oldest-first, so the first question becomes the card title
  const ext = await getExtractor(), todo = open.filter(q => !q.vec);
  if (todo.length) { const out = await ext(todo.map(gtext), { pooling: 'mean', normalize: true });
    out.tolist().forEach((v, i) => todo[i].vec = v); }
  const parent = open.map((_, i) => i), find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
    let dot = 0; for (let k = 0; k < open[i].vec.length; k++) dot += open[i].vec[k] * open[j].vec[k];   // cosine (vectors are normalized)
    if (dot >= THRESHOLD) parent[find(j)] = find(i);
  }
  return collect(open, find);
}

const STOP = new Set('a an the i me my we you is are was were am be do does did how what why when where which who can could should would to of in on at for with and or but it this that these those not no so if as by from about into please help question get got have has just really'.split(' '));
const words = t => new Set(t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w)));
function localGroups(open) {                  // fallback: word overlap (Jaccard), merged with union-find
  const ws = open.map(q => words(gtext(q))), parent = open.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
    const shared = [...ws[i]].filter(w => ws[j].has(w)).length, union = ws[i].size + ws[j].size - shared;
    if (shared >= 2 && shared / union >= 0.5) parent[find(j)] = find(i);
  }
  return collect(open, find);
}

async function regroup(code) {
  const r = rooms[code];
  if (![...r.clients].some(c => c.session.role === 'teacher')) return;   // only work when a teacher is watching
  const open = r.questions.filter(q => !q.resolved).slice(-80);
  let groups = [], mode = 'keywords';
  if (open.length >= 2) {
    try { groups = await embedGroups(open); mode = 'ai'; }
    catch (e) { if (!warned) { warned = true; console.log('Model unavailable, using keyword matching:', e.message); } groups = localGroups(open); }
  }
  const valid = new Set(open.map(q => q.id)), seen = new Set();
  r.groups = groups.map(g => ({ summary: String(g.summary || '').slice(0, 200),
    ids: (g.ids || []).filter(i => valid.has(i) && !seen.has(i) && seen.add(i)) })).filter(g => g.ids.length >= 2);
  r.mode = mode; broadcast(code);
}
const timers = {};
const scheduleGroup = code => { clearTimeout(timers[code]); timers[code] = setTimeout(() => regroup(code), 2500); };

function groupsFor(r) {                       // "people" = distinct askers + "me too" voters across the group
  const byId = new Map(r.questions.map(q => [q.id, q]));
  return r.groups.map(g => {
    const qs = g.ids.map(i => byId.get(i)).filter(q => q && !q.resolved);
    if (qs.length < 2) return null;
    const p = new Set(); qs.forEach(q => { p.add(q.user); q.voters.forEach(v => p.add(v)); });
    return { ids: qs.map(q => q.id), summary: g.summary, people: p.size };
  }).filter(Boolean);
}
function snapshot(code, s) {                  // anonymous: nobody else's username or token is ever sent, only role + "mine"
  const r = rooms[code];
  return { you: { role: s.role, room: code, user: s.user },
    groups: s.role === 'teacher' ? groupsFor(r) : [], grouping: r.mode,
    questions: r.questions.map(q => ({
      id: q.id, text: q.text, code: q.code, time: q.time, resolved: q.resolved,
      comments: q.comments.map(c => ({ id: c.id, role: c.role, text: c.text, code: c.code, time: c.time,
        votes: c.voters.size, voted: c.voters.has(s.user), mine: c.user === s.user })),
      votes: q.voters.size, voted: q.voters.has(s.user), mine: q.user === s.user })) };
}
function broadcast(code) {
  for (const c of rooms[code].clients) c.res.write(`data: ${JSON.stringify(snapshot(code, c.session))}\n\n`);
}
const body = req => new Promise(ok => { let d = ''; req.on('data', c => (d += c, d.length > 1e5 && req.destroy()));
  req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); });
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const clean = t => String(t || '').trim().slice(0, 500);
// keep indentation; drop leading blank lines and trailing whitespace
const cleanCode = t => String(t || '').replace(/\r\n?/g, '\n').replace(/^\s*\n|\s+$/g, '').slice(0, 5000);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    const s = sessions[url.searchParams.get('token')];
    if (!s) return send(res, 401, { error: 'Session expired. Please join again.' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const client = { res, session: s }; rooms[s.room].clients.add(client);
    res.write(`data: ${JSON.stringify(snapshot(s.room, s))}\n\n`);
    if (s.role === 'teacher') scheduleGroup(s.room);
    const beat = setInterval(() => res.write(': ping\n\n'), 25000);
    return req.on('close', () => { clearInterval(beat); rooms[s.room].clients.delete(client); });
  }
  if (req.method !== 'POST') return send(res, 404, {});
  const b = await body(req);

  if (url.pathname === '/api/join') {
    let s = sessions[b.token];
    if (!s) {
      const code = String(b.room || '').trim().toUpperCase().slice(0, 20);
      if (!code) return send(res, 400, { error: 'Enter a class code.' });
      const user = String(b.user || '').trim().toLowerCase();   // demo sign-in: a username, no password
      if (!/^[a-z0-9_.-]{1,24}$/.test(user)) return send(res, 400, { error: 'Enter a username (letters, numbers, . _ - up to 24).' });
      const role = b.role === 'teacher' ? 'teacher' : 'student';
      if (role === 'teacher' && b.pin !== TEACHER_PIN) return send(res, 403, { error: 'Wrong teacher PIN.' });
      room(code);
      const token = crypto.randomBytes(16).toString('hex');
      s = sessions[token] = { token, room: code, role, user, last: 0 };
      save();
    }
    return send(res, 200, { token: s.token });
  }

  const s = sessions[b.token];
  if (!s) return send(res, 401, { error: 'Session expired. Please join again.' });
  if (url.pathname === '/api/logout') { delete sessions[s.token]; save(); return send(res, 200, { ok: true }); }
  const r = rooms[s.room];
  const targets = (Array.isArray(b.ids) ? b.ids : [b.id]).map(id => r.questions.find(x => x.id === id)).filter(Boolean);

  if (url.pathname === '/api/ask' && s.role === 'student') {
    const text = clean(b.text), code = cleanCode(b.code);
    if (!text && !code) return send(res, 400, { error: 'Type a question first.' });
    if (Date.now() - s.last < 3000) return send(res, 429, { error: 'Easy there. Wait a few seconds between questions.' });
    s.last = Date.now();
    r.questions.push({ id: ++r.seq, user: s.user, text, code, time: Date.now(), resolved: false, comments: [], voters: new Set() });
    scheduleGroup(s.room);
  } else if (url.pathname === '/api/vote' && targets[0] && s.role === 'student') {
    const q = targets[0]; q.voters.has(s.user) ? q.voters.delete(s.user) : q.voters.add(s.user);
  } else if (url.pathname === '/api/comment' && targets.length) {   // anyone comments; only teachers post to a whole group at once
    const text = clean(b.text), code = cleanCode(b.code);
    if (!text && !code) return send(res, 400, { error: 'Write a comment first.' });
    if (s.role === 'student') {
      if (Date.now() - (s.lastComment || 0) < 2000) return send(res, 429, { error: 'Easy there. Wait a moment between comments.' });
      s.lastComment = Date.now();
    }
    (s.role === 'teacher' ? targets : targets.slice(0, 1)).forEach(q =>
      q.comments.push({ id: ++r.cseq, user: s.user, role: s.role, text, code, time: Date.now(), voters: new Set() }));
  } else if (url.pathname === '/api/upvote' && targets[0]) {
    const c = targets[0].comments.find(x => x.id === b.cid);
    if (!c || c.user === s.user) return send(res, 400, { error: 'You can only upvote other people’s comments.' });
    c.voters.has(s.user) ? c.voters.delete(s.user) : c.voters.add(s.user);
  } else if (url.pathname === '/api/resolve' && targets.length && s.role === 'teacher') {
    const to = !targets[0].resolved; targets.forEach(q => q.resolved = to); scheduleGroup(s.room);
  } else return send(res, 400, { error: 'Not allowed.' });
  broadcast(s.room); save(); send(res, 200, { ok: true });
}).listen(PORT, () => {
  console.log(`Class chat running at http://localhost:${PORT}  (teacher PIN: ${TEACHER_PIN})`);
  console.log('Loading the similarity model (first run downloads ~25 MB)...');
  getExtractor().then(() => console.log('Similarity model ready.')).catch(e => { warned = true; console.log('Model could not load, using keyword matching:', e.message); });
});
