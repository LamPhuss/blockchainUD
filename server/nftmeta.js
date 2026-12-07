// NFT metadata: read tokenURI on chain, fetch the JSON, keep { name, image }. The URI is chosen by the collection
// creator, so this is a request to an arbitrary place: only https and ipfs (through a public gateway) or inline
// data: JSON, no redirects, no private or local addresses, a size cap and a timeout.
import dns from 'node:dns/promises';
import net from 'node:net';
import { cleanText } from './text.js';

const OK_TTL = 24 * 3600_000;
const ERR_TTL = 3600_000;

/** True for loopback, private, link-local, CGNAT, multicast, reserved and the IPv6 equivalents. */
export function isPrivateIp(ip) {
  const v = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const s = v.toLowerCase();
  return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9')
    || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff');
}

export function createMetaFetcher({
  store, chain, gateway = 'https://ipfs.io/ipfs/', timeoutMs = 8000, maxBytes = 256 * 1024,
  fetchImpl = fetch, lookup = (host) => dns.lookup(host, { all: true }), now = Date.now,
}) {
  /** tokenURI → an https URL to fetch, inline JSON text, or null when the scheme is not allowed. */
  function locate(uri) {
    const s = String(uri || '').trim();
    if (s.startsWith('ipfs://')) return { url: gateway + s.slice(7).replace(/^ipfs\//, '') };
    if (s.startsWith('https://')) return { url: s };
    const m = /^data:application\/json(;base64)?,(.*)$/s.exec(s);
    if (m) return { inline: m[1] ? Buffer.from(m[2], 'base64').toString('utf8') : decodeURIComponent(m[2]) };
    return null;
  }

  async function assertPublic(url) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('only https');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) {
      if (isPrivateIp(host)) throw new Error('private address');
      return;
    }
    const addrs = await lookup(host);
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('private address');
  }

  async function fetchText(url) {
    await assertPublic(url);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { redirect: 'manual', signal: ctl.signal, headers: { accept: 'application/json' } });
      if (res.status >= 300 && res.status < 400) throw new Error('redirects are not followed');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { ctl.abort(); throw new Error('metadata too large'); }
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString('utf8');
    } finally {
      clearTimeout(t);
    }
  }

  /** Image link kept only if the site may show it (https or ipfs). */
  const safeImage = (v) => {
    const s = String(v || '').trim();
    return /^(https|ipfs):\/\/\S{3,400}$/.test(s) ? s : null;
  };

  async function load(collection, tokenId) {
    let uri = null;
    try {
      uri = await chain.tokenURI(collection, tokenId);
      const where = locate(uri);
      if (!where) throw new Error('unsupported metadata link');
      const text = where.inline ?? await fetchText(where.url);
      const json = JSON.parse(text);
      const meta = { uri, name: cleanText(json?.name, 100) || null, image: safeImage(json?.image ?? json?.image_url), error: null };
      store.tokenMeta.set(collection, tokenId, meta);
      return meta;
    } catch (e) {
      const meta = { uri, name: null, image: null, error: String(e?.shortMessage || e?.message || e).slice(0, 200) };
      store.tokenMeta.set(collection, tokenId, meta);
      return meta;
    }
  }

  // a few fetches at a time; repeated requests for the same token share one fetch
  const inflight = new Map();
  let running = 0;
  const waiting = [];
  async function slot(fn) {
    if (running >= 4) await new Promise((r) => waiting.push(r));
    running++;
    try { return await fn(); } finally { running--; waiting.shift()?.(); }
  }

  /** Cached metadata, fetched when missing or stale. */
  function get(collection, tokenId) {
    const c = store.tokenMeta.get(collection, tokenId);
    if (c && now() - c.fetchedAt < (c.error ? ERR_TTL : OK_TTL)) return Promise.resolve(c);
    const key = `${collection}:${tokenId}`;
    if (!inflight.has(key)) {
      inflight.set(key, slot(() => load(collection, tokenId)).finally(() => inflight.delete(key)));
    }
    return inflight.get(key);
  }

  /** Cached value right away (or null) and a fetch in the background: for long lists. */
  function peek(collection, tokenId) {
    const c = store.tokenMeta.get(collection, tokenId);
    if (!c || now() - c.fetchedAt >= (c.error ? ERR_TTL : OK_TTL)) get(collection, tokenId).catch(() => {});
    return c;
  }

  return { get, peek, locate };
}
