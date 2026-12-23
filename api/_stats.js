// api/_stats.js — records AI usage per provider per day (UTC) in Firestore. Not a public route (file name starts with "_").
// Uses the same private stats-reader login as the dashboard (STATS_READER_EMAIL / STATS_READER_PASSWORD).
const API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyAPMGneW4zFV-6MSiqsue5TPqG-U6HDcOM';
const PROJECT = process.env.FIREBASE_PROJECT_ID || 'academycbt-92669';
let cached = { token: null, exp: 0 };

async function token() {
  if (cached.token && cached.exp > Date.now()) return cached.token;
  const email = process.env.STATS_READER_EMAIL, password = process.env.STATS_READER_PASSWORD;
  if (!email || !password) throw new Error('stats login not set');
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const j = await r.json();
  if (!r.ok || !j.idToken) throw new Error('stats login failed');
  cached = { token: j.idToken, exp: Date.now() + 50 * 60e3 };
  return cached.token;
}

// Who is calling? Reads the signed-in user's token if the app sent one (never blocks, never required).
const idCache = new Map();
async function who(req) {
  try {
    const h = String((req.headers && req.headers.authorization) || ''), t = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!t) return null;
    const c = idCache.get(t); if (c && c.exp > Date.now()) return c.u;
    const r = await Promise.race([fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: t }) }), new Promise((res) => setTimeout(() => res(null), 2500))]);
    if (!r || !r.ok) return null;
    const u = ((await r.json()).users || [])[0]; if (!u) return null;
    const o = { uid: u.localId, email: u.email || '', name: u.displayName || '' };
    if (idCache.size > 500) idCache.clear(); idCache.set(t, { u: o, exp: Date.now() + 5 * 60e3 });
    return o;
  } catch (e) { return null; }
}
// Token numbers: the provider's own count when it gives one, otherwise an estimate (about 4 characters per token).
function tokens(usage, messages, outChars, nImages) {
  const pi = usage && (usage.prompt_tokens != null ? usage.prompt_tokens : usage.input_tokens), po = usage && (usage.completion_tokens != null ? usage.completion_tokens : usage.output_tokens);
  if (pi != null || po != null) return { tokIn: Number(pi) || 0, tokOut: Number(po) || 0, tokEst: false };
  const text = JSON.stringify(messages || [], (k, v) => (typeof v === 'string' && v.indexOf('data:image') === 0) ? '' : v).length;
  return { tokIn: Math.ceil(text / 4) + (nImages || 0) * 1000, tokOut: Math.ceil((outChars || 0) / 4), tokEst: true };
}

const num = (h, k) => { const v = h && h.get ? h.get(k) : null; const n = Number(v); return v !== null && v !== '' && isFinite(n) ? n : null; };

function writes(doc, fields, mask, transforms, outcome, info, day, useT, inc) {
  const w = [{ update: { name: doc, fields }, updateMask: { fieldPaths: mask }, updateTransforms: transforms }];
  if (outcome === 'ok') {                                   // one record per person per day: who used the AI and how much
    const u = info.user && info.user.uid ? info.user : { uid: 'anonymous', name: 'Not signed in', email: '' };
    const udoc = doc.slice(0, doc.indexOf('/ai_daily/')) + '/ai_users/' + day + '_' + u.uid;
    w.push({ update: { name: udoc, fields: { day: { stringValue: day }, uid: { stringValue: u.uid }, name: { stringValue: String(u.name || '').slice(0, 80) }, email: { stringValue: String(u.email || '').slice(0, 120) }, lastAt: { timestampValue: new Date().toISOString() } } },
      updateMask: { fieldPaths: ['day', 'uid', 'name', 'email', 'lastAt'] }, updateTransforms: [inc('requests')].concat(useT) });
  }
  // one line per request with the exact time, so the dashboard can show AI use for any window (last 10 minutes, etc.)
  const eu = info.user && info.user.uid ? info.user : { uid: 'anonymous', name: 'Not signed in', email: '' };
  let id = ''; const cs = 'abcdefghijklmnopqrstuvwxyz0123456789'; for (let i = 0; i < 20; i++) id += cs[Math.floor(Math.random() * cs.length)];
  const S = (v) => ({ stringValue: String(v == null ? '' : v).slice(0, 120) }), I = (v) => ({ integerValue: String(Math.max(0, Math.round(Number(v) || 0))) });
  w.push({ update: { name: doc.slice(0, doc.indexOf('/ai_daily/')) + '/ai_events/' + id, fields: {
    at: { timestampValue: new Date().toISOString() }, day: S(day), provider: fields.provider, outcome: S(outcome), kind: S(info.kind || ''), model: S(info.model),
    uid: S(eu.uid), name: S(eu.name), email: S(eu.email), tokIn: I(outcome === 'ok' ? info.tokIn : 0), tokOut: I(outcome === 'ok' ? info.tokOut : 0), tokEst: I(info.tokEst ? 1 : 0) } }, currentDocument: { exists: false } });
  return w;
}

// outcome: 'ok' | 'rate_limited' | 'errors'.  info: { model, headers, status, isImage, message }
async function doBump(provider, outcome, info) {
  info = info || {};
  const day = new Date().toISOString().slice(0, 10);
  const doc = 'projects/' + PROJECT + '/databases/(default)/documents/ai_daily/' + day + '_' + provider;
  const fields = { day: { stringValue: day }, provider: { stringValue: provider }, lastModel: { stringValue: String(info.model || '') }, lastAt: { timestampValue: new Date().toISOString() } };
  const mask = ['day', 'provider', 'lastModel', 'lastAt'];
  if (outcome !== 'ok') {
    fields.lastIssueAt = { timestampValue: new Date().toISOString() }; mask.push('lastIssueAt');
    fields.lastIssue = { stringValue: String(info.message || ('HTTP ' + (info.status || '?'))).slice(0, 200) }; mask.push('lastIssue');
    if (outcome === 'rate_limited') { fields.lastLimitAt = { timestampValue: new Date().toISOString() }; mask.push('lastLimitAt'); }
  }
  const h = info.headers, snap = { limReq: num(h, 'x-ratelimit-limit-requests'), remReq: num(h, 'x-ratelimit-remaining-requests'), limTok: num(h, 'x-ratelimit-limit-tokens'), remTok: num(h, 'x-ratelimit-remaining-tokens') };
  Object.keys(snap).forEach((k) => { if (snap[k] !== null) { fields[k] = { integerValue: String(Math.round(snap[k])) }; mask.push(k); } });
  const inc = (f) => ({ fieldPath: f, increment: { integerValue: '1' } });
  const incBy = (f, n) => ({ fieldPath: f, increment: { integerValue: String(Math.max(0, Math.round(n || 0))) } });
  const transforms = [inc(outcome), inc(info.isImage ? 'images' : 'texts')];
  const useT = [];
  if (outcome === 'ok') {
    useT.push(inc(info.kind === 'quiz' ? 'quizzes' : 'gradings'));
    if (info.tokIn != null) { useT.push(incBy('tokIn', info.tokIn), incBy('tokOut', info.tokOut)); if (info.tokEst) useT.push(inc('tokEst')); }
    useT.forEach((t) => transforms.push(t));
  }
  const tok = await token();
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents:commit', {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: writes(doc, fields, mask, transforms, outcome, info, day, useT, inc) })
  });
  if (!r.ok) { cached.token = null; throw new Error('commit ' + r.status); }
}

// never slows or breaks grading: waits at most 2 s and swallows every error
async function bump(provider, outcome, info) {
  try { await Promise.race([doBump(provider, outcome, info), new Promise((res) => setTimeout(res, 2000))]); } catch (e) { /* ignore */ }
}
module.exports = { bump, who, tokens };
