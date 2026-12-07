// Sign-In with Ethereum (EIP-4361). The wallet signs a plain message (no transaction, no gas); the server checks
// the domain, the one-time nonce, the time window, the chain and the signature, then opens a session.
// Session ids live only in the HttpOnly cookie; the database keeps their SHA-256. Writes need the CSRF token.
import crypto from 'node:crypto';
import express from 'express';
import { verifyMessage } from 'viem';
import { generateSiweNonce, parseSiweMessage, validateSiweMessage } from 'viem/siwe';
import { wrap } from './async.js';

const NONCE_TTL_MS = 10 * 60_000;
const MAX_NONCES = 50_000;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createAuth({ store, origin, chainIds, sessionTtlMs = 7 * 24 * 3600_000, secure = false, now = Date.now }) {
  const url = new URL(origin);
  const domain = url.host;
  const cookieName = secure ? '__Host-sealpad_sid' : 'sealpad_sid';
  const preName = secure ? '__Host-sealpad_pre' : 'sealpad_pre';
  // nonce -> { pre, exp }. A nonce only signs in the browser that asked for it (its pre-login cookie), so a
  // message signed on a phishing page for this domain cannot be replayed here. One process; a restart only
  // forces a new nonce.
  const nonces = new Map();
  const sweep = () => { const t = now(); for (const [n, v] of nonces) if (v.exp <= t) nonces.delete(n); };
  const sweeper = setInterval(sweep, 60_000);
  sweeper.unref?.();

  function issueNonce(pre) {
    if (nonces.size >= MAX_NONCES) sweep();
    if (nonces.size >= MAX_NONCES) return null;
    const nonce = generateSiweNonce();
    nonces.set(nonce, { pre, exp: now() + NONCE_TTL_MS });
    return nonce;
  }

  function takeNonce(nonce, pre) {
    const v = nonces.get(nonce);
    nonces.delete(nonce);
    return v != null && v.exp > now() && (v.pre == null || v.pre === pre);
  }

  /** Checks a signed message. Returns { address } or { error }. */
  async function verify(message, signature, pre = null) {
    if (typeof message !== 'string' || message.length > 4000 || !/^0x[0-9a-fA-F]{130}$/.test(String(signature))) {
      return { error: 'bad_request' };
    }
    let parsed;
    try {
      parsed = parseSiweMessage(message);
    } catch {
      return { error: 'bad_message' };
    }
    if (!parsed.address || !parsed.nonce || !takeNonce(parsed.nonce, pre)) return { error: 'bad_nonce' };
    if (!validateSiweMessage({ message: parsed, domain, nonce: parsed.nonce, time: new Date(now()) })) return { error: 'bad_message' };
    let uriOrigin = null;
    try { uriOrigin = new URL(parsed.uri).origin; } catch { return { error: 'bad_message' }; }
    if (uriOrigin !== url.origin) return { error: 'bad_message' };
    if (!chainIds.includes(Number(parsed.chainId))) return { error: 'wrong_chain' };
    const ok = await verifyMessage({ address: parsed.address, message, signature }).catch(() => false);
    if (!ok) return { error: 'bad_signature' };
    return { address: parsed.address.toLowerCase() };
  }

  const readCookie = (req, name) => (new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]{64})`).exec(req.headers.cookie || '') || [])[1] ?? null;
  const readSid = (req) => readCookie(req, cookieName);

  /** Attaches req.user = { address, csrf } when the cookie holds a live session. */
  function session(req, res, next) {
    const sid = readSid(req);
    const s = sid ? store.sessions.get(sha256(sid), now()) : null;
    req.user = s ? { address: s.address, csrf: s.csrf } : null;
    req.sid = s ? sid : null;
    next();
  }

  /** Signed in, and for writes the CSRF header matches the session. */
  function requireUser(req, res, next) {
    if (!req.user) return res.status(401).json({ ok: false, error: { code: 'not_signed_in', message: 'Connect and sign in with your wallet.' } });
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const token = req.headers['x-csrf-token'];
    if (write && (typeof token !== 'string' || !crypto.timingSafeEqual(Buffer.from(sha256(token)), Buffer.from(sha256(req.user.csrf))))) {
      return res.status(403).json({ ok: false, error: { code: 'csrf_failed', message: 'Refresh the page and try again.' } });
    }
    next();
  }

  const cookie = (value, maxAgeSec) =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;

  function router({ verifyLimit = null, nonceLimit = null } = {}) {
    const r = express.Router();
    r.use((req, res, next) => { res.set('cache-control', 'no-store'); next(); });

    r.get('/nonce', ...(nonceLimit ? [nonceLimit] : []), (req, res) => {
      let pre = readCookie(req, preName);
      if (!pre) {
        pre = crypto.randomBytes(32).toString('hex');
        res.append('set-cookie', `${preName}=${pre}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900${secure ? '; Secure' : ''}`);
      }
      const nonce = issueNonce(pre);
      if (!nonce) return res.status(503).json({ ok: false, error: { code: 'busy', message: 'Try again in a minute.' } });
      res.json({ ok: true, data: { nonce, domain, uri: url.origin, chainIds } });
    });

    r.post('/verify', ...(verifyLimit ? [verifyLimit] : []), express.json({ limit: '8kb' }), wrap(async (req, res) => {
      const v = await verify(req.body?.message, req.body?.signature, readCookie(req, preName));
      if (v.error) return res.status(401).json({ ok: false, error: { code: v.error, message: 'Sign-in failed. Ask for a new message and sign again.' } });
      const sid = crypto.randomBytes(32).toString('hex');
      const csrf = crypto.randomBytes(24).toString('hex');
      if (req.sid) store.sessions.remove(sha256(req.sid));
      store.sessions.create({ idHash: sha256(sid), address: v.address, csrf, expiresAt: now() + sessionTtlMs });
      res.set('set-cookie', cookie(sid, Math.floor(sessionTtlMs / 1000)));
      res.json({ ok: true, data: { address: v.address, csrf } });
    }));

    r.get('/me', (req, res) => {
      res.json({ ok: true, data: req.user ? { address: req.user.address, csrf: req.user.csrf } : null });
    });

    r.post('/logout', requireUser, (req, res) => {
      store.sessions.remove(sha256(req.sid));
      res.set('set-cookie', cookie('', 0));
      res.json({ ok: true, data: null });
    });
    return r;
  }

  return { session, requireUser, router, verify, issueNonce, cookieName, domain, stop: () => clearInterval(sweeper) };
}
