/**
 * analytics.js — server-side proxy for visitor counter
 *
 * POST /api/analytics  { page: string, increment: boolean }
 *   Increments view count (if increment=true) then returns { view_count: number }
 *
 * The client decides whether to increment based on sessionStorage,
 * so each real browser session is counted once.
 *
 * Security:
 *   - CORS: only allows requests from in-hand-salary.com
 *   - Rate limiting: 30 requests per IP per minute (in-memory, best-effort)
 *   - Payload size: requests > 10KB rejected immediately
 *
 * Env vars required:
 *   SUPABASE_URL      e.g. https://xxxx.supabase.co
 *   SUPABASE_ANON_KEY anon/public key
 */

const ALLOWED_ORIGINS = [
  'https://in-hand-salary.com',
  'https://www.in-hand-salary.com'
];

// ── In-memory rate limiter (per function instance, best-effort) ──────────────
const _rl = new Map(); // ip -> [timestamp, ...]
const RL_WINDOW_MS = 60_000;
const RL_MAX       = 30; // generous for analytics — legit users hit this on each page load

function isRateLimited(ip) {
  if (!ip) return false;
  const now  = Date.now();
  const hits = (_rl.get(ip) || []).filter(t => now - t < RL_WINDOW_MS);
  if (hits.length >= RL_MAX) return true;
  hits.push(now);
  _rl.set(ip, hits);
  // Prune map to avoid unbounded memory growth
  if (_rl.size > 5000) {
    for (const [k, v] of _rl) { if (!v.some(t => now - t < RL_WINDOW_MS)) _rl.delete(k); }
  }
  return false;
}

const ALLOWED_PAGES = new Set(['in-hand-salary', 'calculate', 'insights', 'index', 'transparency']);

function getClientIP(headers) {
  return (headers['x-forwarded-for'] || '').split(',')[0].trim() ||
         headers['x-nf-client-connection-ip'] ||
         headers['client-ip'] ||
         null;
}

function getCorsOrigin(origin) {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  if (origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1')) return origin;
  // Only allow OUR own preview deploy, not arbitrary *.netlify.app sites
  const siteId = process.env.SITE_ID || '';
  if (siteId && origin === `https://${siteId}.netlify.app`) return origin;
  return null;
}

exports.handler = async (event) => {
  const origin     = event.headers.origin || '';
  const corsOrigin = getCorsOrigin(origin);
  const corsHeaders = corsOrigin ? {
    'Access-Control-Allow-Origin':  corsOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  } : {};

  // Preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  // Block cross-origin requests from unknown domains
  if (origin && !corsOrigin) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Forbidden' }) };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: corsHeaders, body: 'Method Not Allowed' };
  }

  // Reject oversized payloads early
  if (event.body && event.body.length > 10000) {
    return { statusCode: 413, headers: corsHeaders, body: JSON.stringify({ error: 'Payload too large' }) };
  }

  // Rate limiting
  const clientIP = getClientIP(event.headers);
  if (isRateLimited(clientIP)) {
    return { statusCode: 429, headers: { ...corsHeaders, 'Retry-After': '60' }, body: JSON.stringify({ error: 'Too many requests' }) };
  }

  const SB_URL = process.env.SUPABASE_URL;
  const SB_KEY = process.env.SUPABASE_ANON_KEY;
  if (!SB_URL || !SB_KEY) {
    console.error('analytics: missing SUPABASE_URL or SUPABASE_ANON_KEY');
    return { statusCode: 500, body: JSON.stringify({ error: 'Server misconfiguration' }) };
  }

  let page = 'in-hand-salary';
  let doIncrement = true;
  try {
    const body = JSON.parse(event.body || '{}');
    if (body.page && typeof body.page === 'string') {
      const candidate = body.page.slice(0, 64);
      // Allowlist: reject unknown page names to prevent analytics table pollution
      page = ALLOWED_PAGES.has(candidate) ? candidate : 'in-hand-salary';
    }
    if (body.increment === false) doIncrement = false;
  } catch { /* use defaults */ }

  const authHeaders = {
    'Content-Type': 'application/json',
    'apikey': SB_KEY,
    'Authorization': `Bearer ${SB_KEY}`
  };

  // Increment view count — await so the SELECT below sees the updated value
  if (doIncrement) {
    try {
      await fetch(`${SB_URL}/rest/v1/rpc/increment_view_count`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ target_page: page })
      });
    } catch (e) {
      console.error('analytics: increment failed:', e.message);
    }
  }

  // Fetch current count
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/site_analytics?page_name=eq.${encodeURIComponent(page)}&select=view_count`,
      { headers: authHeaders }
    );
    const data = await res.json();
    const view_count = data?.[0]?.view_count ?? null;

    return {
      statusCode: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify({ view_count })
    };
  } catch (e) {
    console.error('analytics: fetch count failed:', e.message); // server-side only
    return {
      statusCode: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ view_count: null })
    };
  }
};
