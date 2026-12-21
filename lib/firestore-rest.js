// lib/firestore-rest.js — tiny Firestore helper for the server, signing in as the private stats/admin login (no service-account key).
const API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyAPMGneW4zFV-6MSiqsue5TPqG-U6HDcOM';
const PROJECT = process.env.FIREBASE_PROJECT_ID || 'academycbt-92669';
const ROOT = 'projects/' + PROJECT + '/databases/(default)/documents';
const BASE = 'https://firestore.googleapis.com/v1/' + ROOT;
let cached = { token: null, exp: 0 };

async function token() {
  if (cached.token && cached.exp > Date.now()) return cached.token;
  const email = process.env.STATS_READER_EMAIL, password = process.env.STATS_READER_PASSWORD;
  if (!email || !password) throw new Error('STATS_READER_EMAIL / STATS_READER_PASSWORD are not set in Vercel.');
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const j = await r.json();
  if (!r.ok || !j.idToken) throw new Error('The private server login failed (' + ((j.error && j.error.message) || r.status) + ').');
  cached = { token: j.idToken, exp: Date.now() + 50 * 60e3 };
  return cached.token;
}
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  return { stringValue: String(v) };
}
const dec = (f) => !f ? null : 'stringValue' in f ? f.stringValue : 'integerValue' in f ? Number(f.integerValue) : 'doubleValue' in f ? f.doubleValue : 'booleanValue' in f ? f.booleanValue : 'timestampValue' in f ? Date.parse(f.timestampValue) : null;
const fields = (o) => { const r = {}; Object.keys(o).forEach((k) => { r[k] = enc(o[k]); }); return r; };
const docName = (path) => ROOT + '/' + path;
const newId = () => { let s = ''; const c = 'abcdefghijklmnopqrstuvwxyz0123456789'; for (let i = 0; i < 20; i++) s += c[Math.floor(Math.random() * c.length)]; return s; };

async function call(url, body) {
  const tok = await token();
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) { cached.token = null; throw new Error((Array.isArray(j) ? j[0] && j[0].error && j[0].error.message : j.error && j.error.message) || ('Firestore HTTP ' + r.status)); }
  return j;
}
// parent: '' for top-level collections, or 'chats/<uid>' for a sub-collection
async function runQuery(parent, structuredQuery) {
  const rows = await call(BASE + (parent ? '/' + parent : '') + ':runQuery', { structuredQuery });
  return rows.filter((x) => x.document).map((x) => { const o = { id: x.document.name.split('/').pop() }; Object.keys(x.document.fields || {}).forEach((k) => { o[k] = dec(x.document.fields[k]); }); return o; });
}
const commit = (writes) => call(BASE + ':commit', { writes });
module.exports = { runQuery, commit, fields, docName, newId };
