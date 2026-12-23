// POST /api/admin-stats  — private usage statistics for the owner.
// Needs these Vercel environment variables:
//   ADMIN_PASSWORD            the dashboard password. LEAVE IT OUT (delete it in Vercel) for an open dashboard with no password.
//   OPEN_SHOW_EMAILS=true     (open mode only) show full emails; by default they are partly hidden
//   STATS_READER_EMAIL / STATS_READER_PASSWORD   a private Firebase login that exists only for reading these statistics
//                             (no service-account key needed)
//   optional: FIREBASE_API_KEY, FIREBASE_PROJECT_ID (default to your AcademyCBT values)
const crypto = require('crypto');
const MAX_FAILS = 5, FAIL_WINDOW = 10 * 60e3, TOKEN_LIFE = 8 * 3600e3, MAX_DOCS = 5000;
const fails = new Map();

function same(a, b) { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); }
function sign(exp, pw) { return crypto.createHmac('sha256', pw).update('admin|' + exp).digest('hex'); }
function makeToken(pw) { const exp = Date.now() + TOKEN_LIFE; return exp + '.' + sign(exp, pw); }
function tokenOk(tok, pw) { const [exp, sig] = String(tok || '').split('.'); return !!sig && Number(exp) > Date.now() && same(sig, sign(exp, pw)); }
function ipOf(req) { const f = req.headers['x-forwarded-for']; return f ? f.split(',')[0].trim() : (req.socket && req.socket.remoteAddress) || 'x'; }
function dayOf(d) { const p = (n) => ('0' + n).slice(-2); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }

const API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyAPMGneW4zFV-6MSiqsue5TPqG-U6HDcOM';
const PROJECT = process.env.FIREBASE_PROJECT_ID || 'academycbt-92669';
let reader = { token: null, exp: 0 };

async function readerToken() {                       // sign in as the private "stats reader" user
  if (reader.token && reader.exp > Date.now()) return reader.token;
  const email = process.env.STATS_READER_EMAIL, password = process.env.STATS_READER_PASSWORD;
  if (!email || !password) throw new Error('STATS_READER_EMAIL / STATS_READER_PASSWORD are not set in Vercel.');
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const j = await r.json();
  if (!r.ok || !j.idToken) throw new Error('The stats-reader login failed (' + ((j.error && j.error.message) || r.status) + ').');
  reader = { token: j.idToken, exp: Date.now() + 50 * 60e3 };
  return reader.token;
}
function val(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  return null;
}
async function query(collection, cut, limit, orderField, toDay) {
  const tok = await readerToken();
  const sq = { from: [{ collectionId: collection }], orderBy: [{ field: { fieldPath: orderField || 'day' }, direction: 'DESCENDING' }], limit: limit || MAX_DOCS };
  if (cut) {
    const lo = { fieldFilter: { field: { fieldPath: 'day' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: cut } } };
    sq.where = toDay ? { compositeFilter: { op: 'AND', filters: [lo, { fieldFilter: { field: { fieldPath: 'day' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: toDay } } }] } } : lo;   // an exact window, not "everything since"
  }
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents:runQuery', {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: sq })
  });
  const rows = await r.json();
  if (!r.ok) { reader.token = null; throw new Error((rows[0] && rows[0].error && rows[0].error.message) || (rows.error && rows.error.message) || ('Firestore HTTP ' + r.status)); }
  return rows.filter((x) => x.document).map((x) => { const o = {}; const f = x.document.fields || {}; Object.keys(f).forEach((k) => { o[k] = val(f[k]); }); return o; });
}

async function queryEvents(sinceMs, untilMs) {
  const tok = await readerToken();
  const ts = (ms) => ({ timestampValue: new Date(ms).toISOString() });
  const f = (op, ms) => ({ fieldFilter: { field: { fieldPath: 'at' }, op, value: ts(ms) } });
  const sq = { from: [{ collectionId: 'ai_events' }], where: { compositeFilter: { op: 'AND', filters: [f('GREATER_THAN_OR_EQUAL', sinceMs), f('LESS_THAN_OR_EQUAL', untilMs)] } }, orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }], limit: 4000 };
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents:runQuery', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: sq }) });
  const rows = await r.json(); if (!r.ok) throw new Error('events');
  return rows.filter((x) => x.document).map((x) => { const o = {}; const fl = x.document.fields || {}; Object.keys(fl).forEach((k) => { o[k] = val(fl[k]); }); return o; });
}

async function diagnose() {
  const checks = [], add = (name, ok, detail) => checks.push({ name, ok, detail: detail || '' });
  const env = !!(process.env.STATS_READER_EMAIL && process.env.STATS_READER_PASSWORD);
  add('Stats-reader details are set in Vercel', env, env ? '' : 'Add STATS_READER_EMAIL and STATS_READER_PASSWORD in Vercel → Settings → Environment Variables, then redeploy.');
  if (!env) return checks;
  try { await readerToken(); add('The stats-reader can sign in', true); }
  catch (e) { add('The stats-reader can sign in', false, 'Create that user in Firebase → Authentication → Users, with the same email and password as in Vercel. (' + e.message + ')'); return checks; }
  try {
    const a = await query('usage_sessions', null, 1); add('Firestore lets the dashboard read the usage data', true);
    add('Visits recorded so far', a.length > 0, a.length ? 'Latest visit day: ' + a[0].day : 'None yet. Check that js/usage.js is uploaded and index.html loads it, then open the app while signed in and refresh here.');
    const b = await query('usage_exams', null, 1);
    add('Finished exams recorded', b.length > 0, b.length ? 'Latest: ' + b[0].day : 'None yet. Finish one exam in the app.');
  } catch (e) { add('Firestore lets the dashboard read the usage data', false, 'Publish the rules from firestore-rules-FULL.txt, and make sure the email in them matches STATS_READER_EMAIL. (' + e.message + ')'); }
  return checks;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const PW = process.env.ADMIN_PASSWORD;
  const OPEN = !PW;   // no password set in Vercel = open dashboard
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const ip = ipOf(req), now = Date.now();
    const recent = (fails.get(ip) || []).filter((t) => now - t < FAIL_WINDOW);
    if (recent.length >= MAX_FAILS) return res.status(429).json({ error: 'Too many wrong attempts. Try again in a few minutes.' });

    let token = null;
    if (!OPEN) {
      if (!body.token && !body.password) return res.status(401).json({ error: 'Password required.', needPassword: true });  // not counted as a wrong try
      if (body.token && tokenOk(body.token, PW)) token = body.token;
      else if (body.password && same(body.password, PW)) token = makeToken(PW);
      else {
        recent.push(now); fails.set(ip, recent);
        await new Promise((r) => setTimeout(r, 700));
        return res.status(401).json({ error: 'Wrong password.' });
      }
    }

    if (body.diag) return res.status(200).json({ token, checks: await diagnose() });

    const days = Math.max(1, Math.min(120, Number(body.days) || 30));
    const okDay = (x) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);
    const cut = okDay(body.fromDay) ? body.fromDay : dayOf(new Date(Date.now() - days * 864e5));
    const toDay = okDay(body.toDay) ? body.toDay : null;
    const shown = (e) => (OPEN && process.env.OPEN_SHOW_EMAILS !== 'true') ? mask(e) : e;   // open mode hides emails unless you allow them
    await readerToken();   // sign in once, then run both queries
    const since = Number(body.since) || 0, until = Number(body.until) || Date.now();
    const wantEvents = since > Date.now() - 8 * 864e5 && until > since;                   // events are kept as a short, exact log: use them for windows within 8 days
    const events = wantEvents ? await queryEvents(since, until).catch(() => null) : null;
    const [S, E, A, U, AU] = await Promise.all([query('usage_sessions', cut, null, null, toDay), query('usage_exams', cut, null, null, toDay), query('ai_daily', cut, null, null, toDay).catch(() => []), query('app_users', null, MAX_DOCS, 'createdAt').catch(() => []), query('ai_users', cut, null, null, toDay).catch(() => [])]);
    return res.status(200).json({
      token, days, ai: A,
      aiEvents: events && events.map((v) => ({ at: v.at || 0, provider: v.provider, outcome: v.outcome, kind: v.kind, model: v.model, uid: v.uid, name: v.name, email: shown(v.email), tokIn: v.tokIn || 0, tokOut: v.tokOut || 0, tokEst: v.tokEst || 0 })),
      aiUsers: AU.map((v) => ({ day: v.day, uid: v.uid, name: v.name, email: shown(v.email), requests: v.requests || 0, gradings: v.gradings || 0, quizzes: v.quizzes || 0, tokIn: v.tokIn || 0, tokOut: v.tokOut || 0, tokEst: v.tokEst || 0, lastAt: v.lastAt || 0 })),
      users: U.map((v) => ({ uid: v.uid, name: v.name, email: shown(v.email), provider: v.provider, verified: !!v.emailVerified, createdAt: v.createdAt || 0, lastSignIn: v.lastSignIn || 0, lastSeen: v.lastSeen || 0 })),
      sessions: S.map((v) => ({ uid: v.uid, name: v.name, email: shown(v.email), day: v.day, hour: v.hour, views: v.views || 0, ai: v.ai || 0, device: v.device, installed: !!v.installed, start: v.start || 0, lastSeen: v.lastSeen || 0 })),
      exams: E.map((v) => ({ uid: v.uid, subject: v.subject, pct: v.pct, day: v.day, ts: v.ts || 0 }))
    });
  } catch (err) {
    return res.status(500).json({ error: 'Could not load the statistics: ' + (err.message || 'unknown error') });
  }
};
