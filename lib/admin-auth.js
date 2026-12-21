// lib/admin-auth.js — password check for private admin pages (same ADMIN_PASSWORD and 8-hour token as the usage dashboard).
const crypto = require('crypto');
const fails = new Map();
const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const sign = (exp, pw) => crypto.createHmac('sha256', pw).update('admin|' + exp).digest('hex');
const ipOf = (req) => { const f = req.headers['x-forwarded-for']; return f ? f.split(',')[0].trim() : (req.socket && req.socket.remoteAddress) || 'x'; };
// Returns { ok:true, token } or { ok:false, status, error }. A password is REQUIRED here (sending messages to students must never be open).
async function check(req, body) {
  const PW = process.env.ADMIN_PASSWORD;
  if (!PW) return { ok: false, status: 403, error: 'Set ADMIN_PASSWORD in Vercel to use the chat (it must be password protected), then redeploy.' };
  const ip = ipOf(req), now = Date.now(), recent = (fails.get(ip) || []).filter((t) => now - t < 10 * 60e3);
  if (recent.length >= 5) return { ok: false, status: 429, error: 'Too many wrong attempts. Try again in a few minutes.' };
  if (!body.token && !body.password) return { ok: false, status: 401, error: 'Password required.', needPassword: true };
  if (body.token) { const [exp, sig] = String(body.token).split('.'); if (sig && Number(exp) > now && same(sig, sign(exp, PW))) return { ok: true, token: body.token }; }
  if (body.password && same(body.password, PW)) { const exp = now + 8 * 3600e3; return { ok: true, token: exp + '.' + sign(exp, PW) }; }
  recent.push(now); fails.set(ip, recent); await new Promise((r) => setTimeout(r, 700));
  return { ok: false, status: 401, error: 'Wrong password.' };
}
module.exports = { check };
