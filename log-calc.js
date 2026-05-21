/**
 * log-calc.js — server-side proxy for calculation log inserts
 *
 * POST /api/log-calc  { ctc: number }
 *   Fire-and-forget insert into subscribers_in_hand_salary.
 *   Called when user navigates from Calculate → Insights.
 *
 * Security:
 *   - CORS: only allows requests from in-hand-salary.com
 *   - Rate limiting: 10 requests per IP per minute (in-memory, best-effort)
 *   - Payload size: requests > 10KB rejected immediately
 *   - Input: fields validated before insert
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
const RL_MAX       = 10; // 10 calc logs per minute per IP

function isRateLimited(ip) {
  if (!ip) return false;
  const now  = Date.now();
  const hits = (_rl.get(ip) || []).filter(t => now - t < RL_WINDOW_MS);
  if (hits.length >= RL_MAX) return true;
  hits.push(now);
  _rl.set(ip, hits);
  if (_rl.size > 5000) {
    for (const [k, v] of _rl) { if (!v.some(t => now - t < RL_WINDOW_MS)) _rl.delete(k); }
  }
  return false;
}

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

const num = (v) => (typeof v === 'number' && isFinite(v)) ? Math.round(v) : null;
const str = (v, max = 300) => typeof v === 'string' ? v.slice(0, max) : null;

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
    console.error('log-calc: missing SUPABASE_URL or SUPABASE_ANON_KEY');
    return { statusCode: 500, headers: corsHeaders, body: JSON.stringify({ error: 'Server misconfiguration' }) };
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const payload = {
    ctc: num(body.ctc)
  };

  // Strip null fields
  Object.keys(payload).forEach(k => { if (payload[k] === null) delete payload[k]; });

  // Fire-and-forget — respond immediately, insert in background
  fetch(`${SB_URL}/rest/v1/subscribers_in_hand_salary`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SB_KEY,
      'Authorization': `Bearer ${SB_KEY}`,
      'Prefer': 'return=minimal'
    },
    body: JSON.stringify(payload)
  }).catch(e => console.error('log-calc: insert failed:', e.message));

  return {
    statusCode: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ success: true })
  };
};
