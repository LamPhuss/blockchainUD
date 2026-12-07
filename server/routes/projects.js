// Public project pages, and what the project's manager (raise creator / collection owner) can edit:
// the project text and links, and the whitelist (draft → publish → the manager sends setRoot on chain).
import express from 'express';
import { isAddress } from 'viem';
import { cleanMeta } from '../meta.js';
import { parseEntries, buildTree } from '../whitelist.js';
import { ok, fail } from '../respond.js';
import { wrap } from '../async.js';
import { tokenBucket } from '../rate-limit.js';

const PAGE = 24;
const ZERO_ROOT = `0x${'0'.repeat(64)}`;
const WRITE_COOLDOWN_MS = 5_000; // between two whitelist saves or publishes of one project (each is heavy)
export const pageOf = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n >= 1 && n <= 10_000 ? n : 1; };

export function projectsRouter({ store, chain, auth, isAdmin, meta = null, cacheMs = 10_000, proofRpm = 120, cooldownMs = WRITE_COOLDOWN_MS }) {
  const r = express.Router();
  const proofLimit = tokenBucket({ name: 'proof', rpm: proofRpm, burst: 30 });
  const lastWrite = new Map(); // "project:save" / "project:publish" -> time of the last heavy whitelist write
  function cooling(p, res, action) {
    const key = `${p.address}:${action}`;
    const t = Date.now();
    if (t - (lastWrite.get(key) || 0) < cooldownMs) {
      fail(res, 429, 'too_fast', 'Wait a few seconds before saving again.');
      return true;
    }
    lastWrite.set(key, t);
    if (lastWrite.size > 5000) lastWrite.delete(lastWrite.keys().next().value);
    return false;
  }
  const json = express.json({ limit: '2mb' }); // a 20k-wallet CSV fits

  // short cache of on-chain reads: a page view must not cost a dozen RPC calls each time
  const cache = new Map();
  async function cached(key, ttl, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return value;
  }
  const onChain = (p) => cached(`state:${p.address}`, cacheMs, () => (p.kind === 'raise' ? chain.readRaise(p.address) : chain.readCollection(p.address)));
  const managerOf = (p) => cached(`mgr:${p.address}`, 30_000, () => chain.managerOf(p));

  /** Loads :address; hidden projects only for their manager and admins. */
  async function load(req, res) {
    const a = String(req.params.address);
    if (!isAddress(a, { strict: false })) { fail(res, 400, 'bad_address', 'Not a contract address.'); return null; }
    const p = store.projects.get(a);
    if (!p) { fail(res, 404, 'not_found', 'No Sealpad project at this address.'); return null; }
    if (p.hidden && !(req.user && (isAdmin(req.user.address) || req.user.address === p.creator))) {
      fail(res, 404, 'not_found', 'No Sealpad project at this address.');
      return null;
    }
    return p;
  }

  async function loadManaged(req, res) {
    const p = await load(req, res);
    if (!p) return null;
    let manager;
    try { manager = await managerOf(p); } catch { fail(res, 502, 'chain_unavailable', 'Could not reach the chain. Try again.'); return null; }
    if (req.user.address !== manager) { fail(res, 403, 'not_manager', 'Only the project creator can do this.'); return null; }
    return p;
  }

  const audit = (req, action, target, detail) => store.audit.add({ actor: req.user.address, action, target, detail, ip: req.ip });

  r.get('/', (req, res) => {
    const kind = ['raise', 'collection'].includes(req.query.kind) ? req.query.kind : null;
    const page = pageOf(req.query.page);
    const q = String(req.query.q || '').trim().slice(0, 80);
    const mine = req.query.mine === '1' && req.user ? req.user.address : null;
    const { total, items } = store.projects.list({ kind, q, creator: mine, includeHidden: !!mine, limit: PAGE, offset: (page - 1) * PAGE });
    ok(res, items, { total, page, pageSize: PAGE });
  });

  r.get('/:address', wrap(async (req, res) => {
    const p = await load(req, res); if (!p) return;
    const pub = store.published.get(p.address);
    let state = null;
    try { state = await onChain(p); } catch { /* the page still renders from the index */ }
    const onchainRoot = state?.merkleRoot ?? null;
    ok(res, {
      ...p,
      state,
      whitelist: {
        published: pub ? { root: pub.root, count: pub.count, at: pub.at } : null,
        onchainRoot,
        inSync: !!pub && onchainRoot === pub.root,
        draftCount: store.whitelist.count(p.address),
      },
    });
  }));

  r.put('/:address/meta', auth.requireUser, json, wrap(async (req, res) => {
    const p = await loadManaged(req, res); if (!p) return;
    const m = cleanMeta(req.body);
    if (m.errors) return fail(res, 400, 'bad_meta', 'Some fields are not valid.', { fields: m.errors });
    store.projects.setMeta(p.address, m.meta);
    audit(req, 'project.meta', p.address, { fields: Object.keys(m.meta) });
    ok(res, store.projects.get(p.address));
  }));

  // ---- whitelist: the manager edits a draft, then publishes it (root + proofs), then sends setRoot on chain
  r.get('/:address/whitelist', auth.requireUser, wrap(async (req, res) => {
    const p = await loadManaged(req, res); if (!p) return;
    ok(res, { kind: p.kind, entries: store.whitelist.list(p.address), published: store.published.get(p.address)?.root ?? null });
  }));

  r.put('/:address/whitelist', auth.requireUser, json, wrap(async (req, res) => {
    const p = await loadManaged(req, res); if (!p) return;
    const input = typeof req.body?.csv === 'string' ? req.body.csv : req.body?.entries;
    if (input == null) return fail(res, 400, 'bad_request', 'Send csv text or an entries array.');
    const { entries, errors } = parseEntries(input, p.kind, { defaultAmount: req.body?.defaultAmount ?? null });
    if (!errors.length && cooling(p, res, 'save')) return;
    if (errors.length) return fail(res, 400, 'bad_whitelist', `${errors.length} line(s) need fixing. Nothing was saved.`, { lines: errors.slice(0, 100) });
    store.whitelist.replace(p.address, entries);
    audit(req, 'whitelist.save', p.address, { count: entries.length });
    ok(res, { count: entries.length });
  }));

  r.post('/:address/whitelist/publish', auth.requireUser, wrap(async (req, res) => {
    const p = await loadManaged(req, res); if (!p) return;
    const entries = store.whitelist.list(p.address);
    if (!entries.length) return fail(res, 400, 'empty_whitelist', 'Add at least one wallet first.');
    if (cooling(p, res, 'publish')) return;
    const tree = buildTree(entries);
    store.published.set(p.address, { root: tree.root, proofs: tree.proofs, count: tree.count, by: req.user.address });
    cache.delete(`state:${p.address}`);
    audit(req, 'whitelist.publish', p.address, { root: tree.root, count: tree.count });
    // the web app now asks the manager's wallet to call setRoot(root)
    ok(res, { root: tree.root, count: tree.count });
  }));

  // ---- public: is this wallet on the list, and with what proof
  r.get('/:address/proof/:wallet', proofLimit, wrap(async (req, res) => {
    const p = await load(req, res); if (!p) return;
    if (!isAddress(String(req.params.wallet), { strict: false })) return fail(res, 400, 'bad_wallet', 'Not a wallet address.');
    const pub = store.published.get(p.address);
    let onchainRoot = null;
    try { onchainRoot = (await onChain(p)).merkleRoot; } catch { /* reported as unknown */ }
    const hit = pub ? store.published.proof(p.address, req.params.wallet) : null;
    ok(res, {
      listed: !!hit,
      amount: hit?.amount ?? null,
      proof: hit?.proof ?? [],
      root: pub?.root ?? null,
      // proofs only work once the published root is the one on chain
      inSync: !!pub && onchainRoot === pub.root,
      onchainRoot: onchainRoot === ZERO_ROOT ? null : onchainRoot,
    });
  }));

  // ---- NFTs (from the indexer): a wallet's tokens, and live market listings, with their metadata
  async function withMeta(p, ids, { wait = 24 } = {}) {
    if (!meta) return ids.map((id) => ({ tokenId: id }));
    return Promise.all(ids.map(async (id, i) => {
      const m = i < wait ? await meta.get(p.address, id) : meta.peek(p.address, id);
      return { tokenId: id, name: m?.name ?? null, image: m?.image ?? null };
    }));
  }

  r.get('/:address/nfts', wrap(async (req, res) => {
    const p = await load(req, res); if (!p) return;
    if (p.kind !== 'collection') return fail(res, 400, 'not_collection', 'Only collections have NFTs.');
    const owner = String(req.query.owner || '');
    if (!isAddress(owner, { strict: false })) return fail(res, 400, 'bad_wallet', 'Give an owner wallet address.');
    ok(res, await withMeta(p, store.nfts.ownedBy(p.address, owner)));
  }));

  r.get('/:address/listings', wrap(async (req, res) => {
    const p = await load(req, res); if (!p) return;
    if (p.kind !== 'collection') return fail(res, 400, 'not_collection', 'Only collections have listings.');
    const indexed = store.nfts.listings(p.address);
    // the index can lag an approval change: confirm on chain (cached briefly)
    let live = indexed;
    try {
      const flags = await cached(`live:${p.address}:${indexed.map((l) => l.tokenId).join(',')}`, 15_000,
        () => chain.liveListings(p.address, indexed.map((l) => l.tokenId)));
      live = indexed.filter((_, i) => flags[i]);
    } catch { /* show the index when the chain is unreachable; buy re-checks on chain */ }
    const metas = await withMeta(p, live.map((l) => l.tokenId));
    ok(res, live.map((l, i) => ({ ...l, ...metas[i] })));
  }));

  r.post('/:address/metadata/refresh', auth.requireUser, wrap(async (req, res) => {
    const p = await loadManaged(req, res); if (!p) return;
    store.tokenMeta.clear(p.address);
    audit(req, 'metadata.refresh', p.address, null);
    ok(res, { cleared: true });
  }));

  return r;
}
