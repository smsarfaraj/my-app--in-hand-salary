/**
 * feedback.js — server-side proxy for feedback_in_hand_salary inserts
 *
 * Security:
 *   - CORS: only allows requests from in-hand-salary.com
 *   - Rate limiting: 5 requests per IP per minute (in-memory, best-effort)
 *   - Input: all fields sanitized and length-capped before insert
 *   - Payload size: requests > 10KB rejected immediately
 *   - No IP or user-agent stored — feedback is fully anonymous
 *
 * Env vars (Netlify dashboard):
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
const RL_MAX       = 5; // 5 feedback submissions per minute per IP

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

function getCorsOrigin(origin) {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  if (origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1')) return origin;
  // Only allow OUR own preview deploy, not arbitrary *.netlify.app sites
  const siteId = process.env.SITE_ID || '';
  if (siteId && origin === `https://${siteId}.netlify.app`) return origin;
  return null;
}

const str = (v, max = 500) => typeof v === 'string' ? v.slice(0, max) : null;

exports.handler = async (event) => {
  const origin      = event.headers.origin || '';
  const corsOrigin  = getCorsOrigin(origin);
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

  // Rate limiting (IP used only for throttling — not stored)
  const clientIP = (event.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
                   event.headers['x-nf-client-connection-ip'] ||
                   event.headers['client-ip'] || null;
  if (isRateLimited(clientIP)) {
    return { statusCode: 429, headers: { ...corsHeaders, 'Retry-After': '60' }, body: JSON.stringify({ error: 'Too many requests' }) };
  }

  const SB_URL = process.env.SUPABASE_URL;
  const SB_KEY = process.env.SUPABASE_ANON_KEY;
  if (!SB_URL || !SB_KEY) {
    console.error('feedback: missing SUPABASE_URL or SUPABASE_ANON_KEY');
    return { statusCode: 500, body: JSON.stringify({ error: 'Server misconfiguration' }) };
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  // Sanitize + whitelist — only two fields, fully anonymous
  const payload = {
    How_Accurate: str(body.How_Accurate, 50),
    feedback:     str(body.feedback, 2000)
  };

  // Strip null fields — no point inserting nulls for optional fields
  Object.keys(payload).forEach(k => { if (payload[k] === null) delete payload[k]; });

  try {
    const res = await fetch(`${SB_URL}/rest/v1/feedback_in_hand_salary`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SB_KEY,
        'Authorization': `Bearer ${SB_KEY}`,
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.error(`feedback: insert error ${res.status}:`, errBody);
      // 403 = RLS policy blocking anon insert — fix in Supabase dashboard
      // 400 = schema mismatch — check column names
      const hint = res.status === 403
        ? 'RLS policy may be blocking anon inserts — add INSERT policy for anon role in Supabase'
        : `Supabase returned ${res.status}`;
      return { statusCode: 500, headers: corsHeaders, body: JSON.stringify({ error: 'Insert failed', hint }) };
    }

    return {
      statusCode: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: true })
    };
  } catch (e) {
    console.error('feedback: exception:', e.message);
    return { statusCode: 500, headers: corsHeaders, body: JSON.stringify({ error: 'Internal server error' }) };
  }
};
