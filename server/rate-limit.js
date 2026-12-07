// Per-IP limits for the public API. Token buckets in memory (one process), so a restart forgets them.
// Behind Cloudflare / a proxy, set TRUST_PROXY so req.ip is the visitor and not the proxy.

/**
 * Express reads a number as a hop count but a string as an address list, so "1" from the environment
 * must become 1. As a string it trusts nobody and every visitor behind the proxy shares one bucket.
 */
export function trustProxyValue(v) {
  if (v === 'true') return true;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : v;
}

/** Client key: the IP, or the /64 prefix for IPv6 (one host usually owns a whole /64). */
export function clientKey(req) {
  const ip = String(req.ip || 'unknown').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ip.includes(':')) return ip;
  // expand "::" so every address has 8 groups, then keep the first 4
  const [head, tail = ''] = ip.toLowerCase().split('%')[0].split('::');
  const h = head ? head.split(':') : [];
  const t = ip.includes('::') && tail ? tail.split(':') : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/**
 * Token bucket middleware: `rpm` requests per minute on average, bursts up to `burst`.
 * key(req) picks the bucket (default: the client IP). 429 + Retry-After when empty.
 */
export function tokenBucket({ rpm, burst = rpm, key = clientKey, name = 'api', now = Date.now } = {}) {
  if (!(rpm > 0)) throw new Error(`rate limit ${name}: rpm must be > 0`);
  const perMs = rpm / 60000;
  const buckets = new Map();

  // Drop idle buckets (refilled to full) so the map does not grow with every IP ever seen.
  const sweep = setInterval(() => {
    const t = now();
    for (const [k, b] of buckets) if (b.tokens + (t - b.at) * perMs >= burst) buckets.delete(k);
  }, 60000);
  sweep.unref?.();

  function take(k) {
    const t = now();
    const b = buckets.get(k) || { tokens: burst, at: t };
    b.tokens = Math.min(burst, b.tokens + (t - b.at) * perMs);
    b.at = t;
    buckets.set(k, b);
    if (b.tokens < 1) return { ok: false, retryMs: Math.ceil((1 - b.tokens) / perMs), left: 0 };
    b.tokens -= 1;
    return { ok: true, left: Math.floor(b.tokens) };
  }

  const mw = (req, res, next) => {
    const r = take(key(req));
    res.set('ratelimit-policy', `${burst};w=60;name="${name}"`);
    if (r.ok) return next();
    const retry = Math.max(1, Math.ceil(r.retryMs / 1000));
    res.set('retry-after', String(retry));
    res.status(429).json({ error: 'rate_limited', message: 'Too many requests, slow down.', retryAfter: retry });
  };
  mw.take = take;
  mw.size = () => buckets.size;
  mw.stop = () => clearInterval(sweep);
  return mw;
}

/** At most `max` open connections per IP (for the SSE stream). */
export function concurrentLimit({ max, key = clientKey }) {
  const open = new Map();
  return (req, res, next) => {
    const k = key(req);
    const n = open.get(k) || 0;
    if (n >= max) return res.status(429).json({ error: 'too_many_streams', message: `At most ${max} live streams per address.` });
    open.set(k, n + 1);
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      const left = (open.get(k) || 1) - 1;
      if (left <= 0) open.delete(k); else open.set(k, left);
    };
    req.on('close', release);
    res.on('finish', release);
    next();
  };
}

/** Limits from the environment, with defaults sized for the site (a page load is ~5 API calls). */
export function limitsFromEnv(env = process.env) {
  const n = (k, d) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    apiRpm: n('API_RPM', 240), apiBurst: n('API_BURST', 60),
    cardRpm: n('CARD_RPM', 30), cardBurst: n('CARD_BURST', 10),
    streamMax: n('STREAM_MAX_PER_IP', 6),
    adminFailMax: n('ADMIN_FAIL_MAX', 10),
  };
}
