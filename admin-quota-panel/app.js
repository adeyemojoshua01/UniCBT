// app.js
// Change this to your actual Vercel domain where the CBT app is hosted.
const API_BASE_URL = 'https://academycbt.vercel.app';

async function fetchQuotas() {
  const password = document.getElementById('admin-password').value;
  if (!password) return alert('Please enter the admin password.');

  const errorBox = document.getElementById('error-msg');
  const dashboard = document.getElementById('dashboard');
  
  errorBox.classList.add('hidden');
  dashboard.classList.remove('hidden');
  setLoadingState();

  try {
    const res = await fetch(`${API_BASE_URL}/api/admin-quota?password=${encodeURIComponent(password)}`);
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || 'Failed to fetch');

    renderDashboard(data.quotas);
    // Save password for session so user doesn't have to retype if they refresh
    sessionStorage.setItem('admin_pw', password);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
    dashboard.classList.add('hidden');
  }
}

function setLoadingState() {
  ['groq', 'gemini', 'openrouter', 'cloudflare'].forEach(p => {
    document.getElementById(`${p}-status`).className = 'px-3 py-1 rounded-full text-xs font-bold bg-gray-700 text-white';
    document.getElementById(`${p}-status`).textContent = 'Loading...';
    document.getElementById(`${p}-body`).innerHTML = '<div class="animate-pulse bg-slate-700 h-4 w-3/4 rounded"></div>';
  });
}

function renderDashboard(quotas) {
  // --- GROQ ---
  const g = quotas.groq;
  if (g.status === 'Active') {
    setBadge('groq', 'Active', 'bg-emerald-900 text-emerald-300');
    document.getElementById('groq-body').innerHTML = `
      <div class="flex justify-between border-b border-slate-700 pb-2">
        <span>Requests Remaining:</span> <strong class="text-white">${g.limits.requestsRemaining} / ${g.limits.requests}</strong>
      </div>
      <div class="flex justify-between border-b border-slate-700 pb-2">
        <span>Tokens Remaining:</span> <strong class="text-white">${Number(g.limits.tokensRemaining).toLocaleString()} / ${Number(g.limits.tokens).toLocaleString()}</strong>
      </div>
      <div class="flex justify-between">
        <span>Available Models:</span> <strong class="text-white">${g.models}</strong>
      </div>
    `;
  } else {
    setBadge('groq', g.status, 'bg-red-900 text-red-300');
    document.getElementById('groq-body').innerHTML = `<p class="text-red-400">${g.error || 'Not configured'}</p>`;
  }

  // --- GEMINI ---
  const gem = quotas.gemini;
  if (gem.status === 'Active') {
    setBadge('gemini', 'Active', 'bg-emerald-900 text-emerald-300');
    document.getElementById('gemini-body').innerHTML = `
      <div class="flex justify-between border-b border-slate-700 pb-2">
        <span>Available Models:</span> <strong class="text-white">${gem.models}</strong>
      </div>
      <p class="text-gray-400 text-xs mt-2">${gem.note}</p>
    `;
  } else {
    setBadge('gemini', gem.status, 'bg-red-900 text-red-300');
    document.getElementById('gemini-body').innerHTML = `<p class="text-red-400">${gem.error || 'Not configured'}</p>`;
  }

  // --- OPENROUTER ---
  const or = quotas.openrouter;
  if (or.status === 'Active') {
    setBadge('openrouter', 'Active', 'bg-emerald-900 text-emerald-300');
    document.getElementById('openrouter-body').innerHTML = `
      <div class="flex justify-between border-b border-slate-700 pb-2">
        <span>Usage:</span> <strong class="text-white">$${Number(or.usage).toFixed(4)}</strong>
      </div>
      <div class="flex justify-between border-b border-slate-700 pb-2">
        <span>Total Limit:</span> <strong class="text-white">${or.limit === 'Unlimited' ? 'Unlimited (Free Models)' : '$' + or.limit}</strong>
      </div>
      <div class="flex justify-between">
        <span>Remaining:</span> <strong class="text-emerald-400">${or.remaining === 'Unlimited' ? 'Unlimited' : '$' + Number(or.remaining).toFixed(4)}</strong>
      </div>
    `;
  } else {
    setBadge('openrouter', or.status, 'bg-red-900 text-red-300');
    document.getElementById('openrouter-body').innerHTML = `<p class="text-red-400">${or.error || 'Not configured'}</p>`;
  }

  // --- CLOUDFLARE ---
  const cf = quotas.cloudflare;
  if (cf.status === 'Active (10,000 Neurons/day limit on free tier)') {
    setBadge('cloudflare', 'Active', 'bg-emerald-900 text-emerald-300');
    document.getElementById('cloudflare-body').innerHTML = `
      <p class="text-gray-300 mb-2">Token is valid and working.</p>
      <p class="text-yellow-400 text-xs bg-yellow-900/30 p-2 rounded border border-yellow-700/50">
        <i class="fas fa-info-circle mr-1"></i> Cloudflare resets your free quota of 10,000 Neurons every day at 00:00 UTC.
      </p>
    `;
  } else {
    setBadge('cloudflare', cf.status, 'bg-red-900 text-red-300');
    document.getElementById('cloudflare-body').innerHTML = `<p class="text-red-400">${cf.error || 'Not configured'}</p>`;
  }
}

function setBadge(provider, text, colorClasses) {
  const el = document.getElementById(`${provider}-status`);
  el.textContent = text;
  el.className = `px-3 py-1 rounded-full text-xs font-bold ${colorClasses}`;
}

// Auto-fill password if saved
window.onload = () => {
  const saved = sessionStorage.getItem('admin_pw');
  if (saved) {
    document.getElementById('admin-password').value = saved;
    fetchQuotas();
  }
};
