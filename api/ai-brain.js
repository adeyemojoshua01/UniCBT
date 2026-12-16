// POST /api/ai-brain  — AI proxy with Streaming
const stats = require('./_stats');   // records usage per provider for the dashboard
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

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed. Use POST.' });

  try {
    const providers = buildProviders();
    if (!providers.length) return res.status(500).json({ error: 'No AI provider key configured.' });

    const clientIp = getClientIp(req);
    if (rateLimited(clientIp)) return res.status(429).json({ error: 'Too many grading requests. Please wait a few minutes.' });

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { referenceAnswer, questionText } = body;
    const maxMarks = Number(body.maxMarks) || 10;
    const studentAnswer = String(body.studentAnswer || '').slice(0, MAX_TEXT);

    let images = Array.isArray(body.images) ? body.images : (body.imageBase64 ? [body.imageBase64] : []);
    images = images.filter((u) => typeof u === 'string' && u.indexOf('data:image/') === 0).slice(0, MAX_IMAGES);
    const isImage = body.isImage === true || images.length > 0;

    if (isImage ? !images.length : !studentAnswer) return res.status(400).json({ error: 'Required fields missing.' });
    const user = await stats.who(req);   // who is asking (only if the app sent a sign-in token)

    let messages;
    const mathInstructions =
      'MATH FORMAT RULES: Write every formula in LaTeX. Put each complete expression inside ONE pair of \\( and \\) (inline) or \\[ and \\] (display). ' +
      'Never put \\( or \\) inside another \\( \\) pair, and never split one expression into several pairs. ' +
      'Write functions with a backslash and a space after commands, for example \\sin\\theta \\cos\\theta, \\frac{dy}{dx}, x^{2}. ' +
      'Use **bold** only for short headings, and keep plain words outside the math delimiters.';
    
    const hasRef = referenceAnswer && referenceAnswer.trim() !== '' && referenceAnswer.trim() !== 'General knowledge';
    const refContext = hasRef 
      ? `REFERENCE ANSWER:\n"""${referenceAnswer}"""\n\n` 
      : `QUESTION TEXT:\n"""${questionText || 'Unknown question'}"""\n\nNOTE: No reference answer provided. Solve the QUESTION TEXT step-by-step.\n\n`;

    // NEW, HIGHLY RESTRICTIVE GRADING RULES
    const strictMathPrompt = 
      'CRITICAL GRADING RULES:\n' +
      '1. Assume the student is correct unless there is a blatant, undeniable arithmetic error (like 2+2=5).\n' +
      '2. Mathematics allows for multiple equivalent forms. If the student\'s final answer is mathematically equal to the correct answer (e.g., using a trigonometric identity like sin(3θ)), you MUST award full marks. Do NOT deduct marks just because they used a different identity.\n' +
      '3. DO NOT hallucinate mistakes. Before you claim the student made a mistake, carefully verify their steps. If their algebra is valid, DO NOT penalize them.\n' +
      '4. If you are unsure if an answer is wrong, give them the benefit of the doubt and award full marks.\n';

    const formatInstructions = 
      'Respond in EXACTLY this format (no JSON, no markdown code blocks):\n' +
      'SCORE: <number>\n' +
      'TRANSCRIPTION: <what the student wrote, or NONE if text>\n' +
      'FEEDBACK:\n<your step-by-step feedback here. Act as a tutor.>\n\n' +
      'LENGTH RULES: Never repeat a line, step or equation. Copy at most the first 15 lines of the student\'s working into TRANSCRIPTION and summarise the rest in one short line. ' +
      'Keep FEEDBACK under 250 words, and always finish with the FEEDBACK section.';

    if (isImage) {
      const many = images.length > 1;
      const prompt =
        'You are a fair but rigorous examiner and tutor.\n' +
        strictMathPrompt + '\n' +
        (many ? `The ${images.length} attached images are consecutive pages. Read them in order.\n` : 'The attached image contains a student\'s HANDWRITTEN answer.\n') +
        'Step 1: transcribe the handwriting accurately.\nStep 2: grade the answer.\n\n' + refContext +
        `Award a score between 0 and ${maxMarks}.\n\n` + formatInstructions + '\n' + mathInstructions;

      messages = [{ role: 'user', content: [{ type: 'text', text: prompt }].concat(images.map((url) => ({ type: 'image_url', image_url: { url } }))) }];
    } else {
      const prompt =
        'You are a fair but rigorous examiner and tutor marking a theory question.\n' +
        strictMathPrompt + '\n\n' + refContext +
        `STUDENT ANSWER:\n"""${studentAnswer}"""\n\n` +
        `Award a score between 0 and ${maxMarks}.\n\n` + formatInstructions + '\n' + mathInstructions;

      messages = [{ role: 'user', content: prompt }];
    }

    const started = Date.now();
    const budget = 25000;
    let streamSuccess = false;
    let lastError = 'The AI Brain is currently offline.';

    for (let pi = 0; pi < providers.length && !streamSuccess; pi++) {
      const p = providers[pi];
      if (Date.now() - started > budget) break;
      let candidates = [];
      try {
        if (p.noList) candidates = p.pick([], isImage, []);
        else { const m = await getModels(p); candidates = p.pick(m.list, isImage, m.raw); }
      } catch (e) { lastError = e.message; continue; }
      
      candidates = candidates.slice(0, 2); 
      
      for (let i = 0; i < candidates.length && !streamSuccess; i++) {
        if (Date.now() - started > budget) break;
        try {
          const payload = { model: candidates[i], messages, max_tokens: isImage ? 1100 : 900, temperature: 0.1, stream: true };
          
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 20000); 
          
          const completionRes = await fetch(`${p.base}/chat/completions`, {
            method: 'POST', signal: ctl.signal,
            headers: Object.assign({ Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json' }, p.extraHeaders || {}),
            body: JSON.stringify(payload)
          });

          if (!completionRes.ok) {
            clearTimeout(timer);
            await stats.bump(p.name, completionRes.status === 429 ? 'rate_limited' : 'errors', { model: candidates[i], headers: completionRes.headers, status: completionRes.status, isImage });
            const er = new Error(`Failed (HTTP ${completionRes.status})`); er.tracked = true; throw er;
          }

          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
          
          const reader = completionRes.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';
          let lineBuf = '', lastLine = '', repeats = 0, outLen = 0, stopped = false;
          let usage = null;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            buffer += decoder.decode(value, { stream: true });
            let lines = buffer.split('\n');
            buffer = lines.pop(); 

            for (const line of lines) {
              if (line.trim() === '') continue;
              if (line.trim() === 'data: [DONE]') continue;
              
              if (line.startsWith('data: ')) {
                try {
                  const data = JSON.parse(line.slice(6));
                  if (data.usage) usage = data.usage; else if (data.x_groq && data.x_groq.usage) usage = data.x_groq.usage;   // token counts, when the provider reports them
                  const content = data.choices[0].delta.content || '';
                  if (content) {
                    res.write(content);
                    outLen += content.length;
                    /* runaway-answer guard: the same line again and again, or far too long */
                    lineBuf += content;
                    let nl;
                    while ((nl = lineBuf.indexOf('\n')) >= 0) {
                      const ln = lineBuf.slice(0, nl).trim();
                      lineBuf = lineBuf.slice(nl + 1);
                      if (!ln) continue;
                      if (ln === lastLine) repeats++; else { repeats = 0; lastLine = ln; }
                      if (repeats >= 3) stopped = true;
                    }
                    if (outLen > MAX_OUT) stopped = true;
                  }
                } catch (e) { /* Ignore */ }
              }
            }
            if (stopped) { try { await reader.cancel(); } catch (e) { /* ignore */ } break; }
          }
          
          await stats.bump(p.name, 'ok', Object.assign({ model: candidates[i], headers: completionRes.headers, isImage, kind: 'grade', user }, stats.tokens(usage, messages, outLen, images.length)));   // before the reply ends
          res.end();
          clearTimeout(timer);
          streamSuccess = true;
          return;
        } catch (e) {
          lastError = e.message || lastError;
          if (!e.tracked && !res.headersSent) await stats.bump(p.name, 'errors', { model: candidates[i], message: e.message, isImage });
        }
      }
    }
    
    if (!streamSuccess) throw new Error(lastError);

  } catch (error) {
    if (!res.headersSent) {
      return res.status(500).json({ error: error.message || 'The AI Brain is currently offline.' });
    }
  }
};
