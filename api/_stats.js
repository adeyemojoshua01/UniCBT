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

const num = (h, k) => { const v = h && h.get ? h.get(k) : null; const n = Number(v); return v !== null && v !== '' && isFinite(n) ? n : null; };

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
  const transforms = [inc(outcome), inc(info.isImage ? 'images' : 'texts')];
  const tok = await token();
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents:commit', {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: [{ update: { name: doc, fields }, updateMask: { fieldPaths: mask }, updateTransforms: transforms }] })
  });
  if (!r.ok) { cached.token = null; throw new Error('commit ' + r.status); }
}

// never slows or breaks grading: waits at most 2 s and swallows every error
async function bump(provider, outcome, info) {
  try { await Promise.race([doBump(provider, outcome, info), new Promise((res) => setTimeout(res, 2000))]); } catch (e) { /* ignore */ }
}
module.exports = { bump };
