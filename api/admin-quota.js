// api/admin-quota.js
// Securely fetches quota/usage from AI providers.
// ONLY works if the correct Admin Password is provided.

module.exports = async function handler(req, res) {
  // 1. Simple security check (Set ADMIN_PASSWORD in Vercel Environment Variables)
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123'; // Fallback for testing
  const providedPassword = req.query.password || req.headers['x-admin-password'];

  if (providedPassword !== adminPassword) {
    return res.status(401).json({ error: 'Unauthorized. Invalid Admin Password.' });
  }

  const quotas = {};

  // ==========================================
  // 1. GROQ (Shows models and rate limits)
  // ==========================================
  if (process.env.GROQ_API_KEY) {
    try {
      // Groq shows rate limits in the headers of any request
      const r = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }
      });
      
      const limits = {
        requests: r.headers.get('x-ratelimit-limit-requests') || 'N/A',
        tokens: r.headers.get('x-ratelimit-limit-tokens') || 'N/A',
        requestsRemaining: r.headers.get('x-ratelimit-remaining-requests') || 'N/A',
        tokensRemaining: r.headers.get('x-ratelimit-remaining-tokens') || 'N/A',
      };

      const data = await r.json();
      quotas.groq = {
        status: r.ok ? 'Active' : 'Error',
        models: data.data ? data.data.length : 0,
        limits: limits
      };
    } catch (e) {
      quotas.groq = { status: 'Offline', error: e.message };
    }
  } else {
    quotas.groq = { status: 'Not Configured' };
  }

  // ==========================================
  // 2. GEMINI (Shows daily limit status)
  // ==========================================
  if (process.env.GEMINI_API_KEY) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${process.env.GEMINI_API_KEY}`);
      const data = await r.json();
      quotas.gemini = {
        status: r.ok ? 'Active' : 'Error',
        models: data.models ? data.models.length : 0,
        // Google AI Studio doesn't expose exact remaining tokens via API, 
        // but we can check if the key is valid and working.
        note: 'Google limits are per-minute and per-day. If this says Active, your key is working.'
      };
    } catch (e) {
      quotas.gemini = { status: 'Offline', error: e.message };
    }
  } else {
    quotas.gemini = { status: 'Not Configured' };
  }

  // ==========================================
  // 3. OPENROUTER (Shows credits & usage)
  // ==========================================
  if (process.env.OPENROUTER_API_KEY) {
    try {
      // OpenRouter has a specific endpoint for credits
      const r = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` }
      });
      const data = await r.json();
      
      if (r.ok && data.data) {
        quotas.openrouter = {
          status: 'Active',
          usage: data.data.usage || 0,
          limit: data.data.limit || 'Unlimited',
          remaining: data.data.limit ? (data.data.limit - data.data.usage) : 'Unlimited',
          isFreeTier: data.data.is_free_tier
        };
      } else {
        quotas.openrouter = { status: 'Error', error: data.error?.message || 'Unknown error' };
      }
    } catch (e) {
      quotas.openrouter = { status: 'Offline', error: e.message };
    }
  } else {
    quotas.openrouter = { status: 'Not Configured' };
  }

  // ==========================================
  // 4. CLOUDFLARE (Shows Neurons used)
  // ==========================================
  if (process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID) {
    try {
      // Cloudflare doesn't have a direct "quota" endpoint for Workers AI, but we can verify the token.
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/models/search`, {
        headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` }
      });
      quotas.cloudflare = {
        status: r.ok ? 'Active (10,000 Neurons/day limit on free tier)' : 'Error',
      };
    } catch (e) {
      quotas.cloudflare = { status: 'Offline', error: e.message };
    }
  } else {
    quotas.cloudflare = { status: 'Not Configured' };
  }

  return res.status(200).json({ success: true, quotas });
};
