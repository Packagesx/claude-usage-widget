// ChatGPT plan's Codex limits, read with the login the Codex CLI already saved in ~/.codex/auth.json.
// GET https://chatgpt.com/backend-api/wham/usage → { plan_type, rate_limit: { primary_window, secondary_window },
// additional_rate_limits: [{ limit_name, rate_limit }] }, window = { used_percent, reset_at (unix s), limit_window_seconds }.
// Undocumented (field names follow CodexBar); we only read the token and never refresh or rewrite auth.json.
const fs = require('fs');
const os = require('os');
const path = require('path');

const authPath = () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json');

function windowLabel(sec) {
  if (sec === 18000) return '5 ชม.';
  if (sec === 604800) return 'สัปดาห์';
  if (sec === 2592000) return '30 วัน';
  return sec >= 86400 ? `${Math.round(sec / 86400)} วัน` : `${Math.round(sec / 3600)} ชม.`;
}

function parseCodexUsage(j) {
  if (!j || typeof j !== 'object') return null;
  const rows = [];
  const add = (prefix, rl) => {
    for (const w of [rl && rl.primary_window, rl && rl.secondary_window]) {
      if (!w || typeof w.used_percent !== 'number') continue;
      rows.push({ name: [prefix, windowLabel(Number(w.limit_window_seconds))].filter(Boolean).join(' · '),
        pct: Math.max(0, Math.min(100, w.used_percent)),
        resetsAt: Number(w.reset_at) > 0 ? new Date(Number(w.reset_at) * 1000).toISOString() : null });
    }
  };
  add('', j.rate_limit);
  for (const x of Array.isArray(j.additional_rate_limits) ? j.additional_rate_limits : []) add(x.limit_name || x.metered_feature || '', x.rate_limit);
  return rows.length ? { rows, plan: j.plan_type || null } : null;
}

// Resolves { rows, plan } | null ; rejects with code 'NOAUTH' when Codex isn't signed in with ChatGPT.
async function fetchCodexUsage() {
  let auth;
  try { auth = JSON.parse(fs.readFileSync(authPath(), 'utf8')); } catch { auth = null; }
  const t = auth && auth.tokens;
  if (!t || !t.access_token) throw Object.assign(new Error('codex not signed in'), { code: 'NOAUTH' });
  const headers = { Authorization: `Bearer ${t.access_token}`, Accept: 'application/json', 'User-Agent': 'ClaudeUsageWidget' };
  if (t.account_id) headers['ChatGPT-Account-Id'] = t.account_id;
  const res = await fetch('https://chatgpt.com/backend-api/wham/usage', { headers, signal: AbortSignal.timeout(15000) });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('codex token expired'), { code: 'EXPIRED' });
  if (!res.ok) return null;
  return parseCodexUsage(await res.json());
}

module.exports = { parseCodexUsage, fetchCodexUsage };

if (require.main === module) { // self-check: node src/codex.js
  const assert = require('assert');
  const r = parseCodexUsage({ plan_type: 'plus',
    rate_limit: { primary_window: { used_percent: 37, reset_at: 1764662400, limit_window_seconds: 18000 },
      secondary_window: { used_percent: 12, reset_at: 1765008000, limit_window_seconds: 604800 } },
    additional_rate_limits: [{ limit_name: 'GPT-5.3-Codex-Spark', rate_limit: { primary_window: { used_percent: 140, reset_at: 0, limit_window_seconds: 18000 }, secondary_window: null } }] });
  assert.deepStrictEqual(r.rows.map(x => [x.name, x.pct]), [['5 ชม.', 37], ['สัปดาห์', 12], ['GPT-5.3-Codex-Spark · 5 ชม.', 100]]);
  assert.strictEqual(r.rows[0].resetsAt, '2025-12-02T08:00:00.000Z');
  assert.strictEqual(r.rows[2].resetsAt, null);
  assert.strictEqual(r.plan, 'plus');
  assert.strictEqual(parseCodexUsage({ rate_limit: null }), null);
  assert.strictEqual(parseCodexUsage(null), null);
  console.log('codex parser ok');
}
