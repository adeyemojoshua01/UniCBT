// lib/ai-providers.js — AI provider list + model discovery (same providers, keys and order as api/ai-brain.js). Lives OUTSIDE the api folder, so it is not a web route.
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const MAX_IMAGES = 3;
const MAX_TEXT = 8000;
const RATE_LIMIT = 40;            
const RATE_WINDOW = 10 * 60e3;
const MAX_OUT = 7000;             // stop a runaway answer after this many characters    

const VISION_PREFERENCE = ['qwen/qwen3.8-27b', 'meta-models/muse-spark-open', 'meta-llama/llama-4-maverick-17b-128e-instruct', 'meta-llama/llama-4-scout-17b-16e-instruct'];
const TEXT_PREFERENCE = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768', 'gemma2-9b-it'];

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
function geminiPick(ids) {
  const clean = ids.map((id) => id.replace(/^models\//, '')).filter((id) => /^gemini-/i.test(id) && !/(tts|image|live|embed|audio|thinking|robotics|computer)/i.test(id));
  const score = (id) => (/flash/i.test(id) ? 0 : 1) + (/lite/i.test(id) ? 0.5 : 0);
  return clean.sort((a, b) => score(a) - score(b) || (a < b ? 1 : -1));
}
function envList(name) { return String(process.env[name] || '').split(',').map((x) => x.trim()).filter(Boolean); }

function buildProviders() {
  const all = {
    groq: process.env.GROQ_API_KEY && { name: 'groq', key: process.env.GROQ_API_KEY, base: GROQ_BASE, pick(ids, isImage) { if (isImage) { const c = VISION_PREFERENCE.filter((m) => ids.includes(m)); ids.forEach((id) => { if (/vision|llava|llama-4|scout|maverick/i.test(id) && !c.includes(id)) c.push(id); }); return c; } const textModels = ids.filter((id) => !/vision|whisper|guard/i.test(id)); const c = TEXT_PREFERENCE.filter((m) => textModels.includes(m)); textModels.forEach((id) => { if (!c.includes(id)) c.push(id); }); return c; } },
    gemini: process.env.GEMINI_API_KEY && { name: 'gemini', key: process.env.GEMINI_API_KEY, base: GEMINI_BASE, pick: (ids) => geminiPick(ids) },
    openrouter: process.env.OPENROUTER_API_KEY && { name: 'openrouter', key: process.env.OPENROUTER_API_KEY, base: 'https://openrouter.ai/api/v1', extraHeaders: { 'HTTP-Referer': process.env.SITE_URL || 'https://academycbt.vercel.app', 'X-Title': 'AcademyCBT' }, pick(ids, isImage, raw) { const pinned = envList('OPENROUTER_MODELS').filter((m) => ids.includes(m)); const free = (raw || []).filter((m) => /:free$/i.test(m.id) && !/(embed|moderation|guard)/i.test(m.id)); const ok = free.filter((m) => { const inp = (m.architecture && m.architecture.input_modalities) || ['text']; return isImage ? inp.includes('image') : inp.includes('text'); }).sort((a, b) => (b.context_length || 0) - (a.context_length || 0)).map((m) => m.id); return pinned.concat(ok.filter((id) => !pinned.includes(id))); } },
    cloudflare: process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID && { name: 'cloudflare', key: process.env.CLOUDFLARE_API_TOKEN, noList: true, base: `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`, pick(ids, isImage) { const pinned = envList('CLOUDFLARE_MODELS'); const dflt = isImage ? ['@cf/meta/llama-3.2-11b-vision-instruct', '@cf/meta/llama-4-scout-17b-16e-instruct'] : ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct']; return pinned.concat(dflt.filter((m) => !pinned.includes(m))); } }
  };
  const order = String(process.env.PROVIDER_ORDER || 'groq,gemini,cloudflare,openrouter').split(',').map((x) => x.trim().toLowerCase());
  return order.map((n) => all[n]).filter(Boolean);
}

const hits = new Map();         
const modelCaches = {};         

function getClientIp(req) { const forwarded = req.headers['x-forwarded-for']; return forwarded ? forwarded.split(',')[0].trim() : req.socket.remoteAddress; }
function rateLimited(ip) { const now = Date.now(); const list = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW); if (list.length >= RATE_LIMIT) { hits.set(ip, list); return true; } list.push(now); hits.set(ip, list); return false; }
async function getModels(p, fresh) { const c = modelCaches[p.name]; if (!fresh && c && c.list.length && Date.now() - c.at < 10 * 60e3) return c; const r = await fetch(`${p.base}/models`, { headers: { Authorization: `Bearer ${p.key}` } }); if (!r.ok) throw new Error(`Could not list ${p.name} models`); const j = await r.json(); const raw = j.data || []; const list = raw.map((m) => m.id); modelCaches[p.name] = { at: Date.now(), list, raw }; return modelCaches[p.name]; }


module.exports = { buildProviders, getModels, getClientIp, rateLimited };
