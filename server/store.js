// SQLite storage (node:sqlite, Node >= 22.13). Projects come from the factory events; everything else is
// what creators and admins edit on the site. Addresses are stored lowercase.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { cleanText } from './text.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  address TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('raise', 'collection')),
  chain_id INTEGER NOT NULL,
  creator TEXT NOT NULL,
  token TEXT,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  block INTEGER NOT NULL,
  tx TEXT,
  created_at TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  hidden INTEGER NOT NULL DEFAULT 0,
  verified INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS projects_creator ON projects(creator);
CREATE INDEX IF NOT EXISTS projects_kind ON projects(kind, hidden, block);
CREATE TABLE IF NOT EXISTS whitelist (
  project TEXT NOT NULL,
  address TEXT NOT NULL,
  amount TEXT NOT NULL,
  PRIMARY KEY (project, address)
);
CREATE TABLE IF NOT EXISTS published (
  project TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  count INTEGER NOT NULL,
  published_by TEXT NOT NULL,
  published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS proofs (
  project TEXT NOT NULL,
  address TEXT NOT NULL,
  amount TEXT NOT NULL,
  proof TEXT NOT NULL,
  PRIMARY KEY (project, address)
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT
);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nfts (
  collection TEXT NOT NULL,
  token_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  PRIMARY KEY (collection, token_id)
);
CREATE INDEX IF NOT EXISTS nfts_owner ON nfts(collection, owner);
CREATE TABLE IF NOT EXISTS listings (
  collection TEXT NOT NULL,
  token_id TEXT NOT NULL,
  seller TEXT NOT NULL,
  price TEXT NOT NULL,
  active INTEGER NOT NULL,
  block INTEGER NOT NULL,
  PRIMARY KEY (collection, token_id)
);
CREATE INDEX IF NOT EXISTS listings_active ON listings(collection, active);
CREATE TABLE IF NOT EXISTS token_meta (
  collection TEXT NOT NULL,
  token_id TEXT NOT NULL,
  uri TEXT,
  name TEXT,
  image TEXT,
  error TEXT,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (collection, token_id)
);
`;

const lc = (a) => String(a).toLowerCase();
const nowIso = () => new Date().toISOString();

function rowToProject(r) {
  if (!r) return null;
  return {
    address: r.address, kind: r.kind, chainId: r.chain_id, creator: r.creator, token: r.token,
    name: r.name, symbol: r.symbol, block: r.block, tx: r.tx, createdAt: r.created_at,
    meta: JSON.parse(r.meta), hidden: !!r.hidden, verified: !!r.verified, updatedAt: r.updated_at,
  };
}

export function openStore(file = ':memory:') {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  const projects = {
    /** From a factory event. Re-indexing the same project changes nothing the creator edited. */
    upsert(p) {
      const t = nowIso();
      db.prepare(`INSERT INTO projects (address, kind, chain_id, creator, token, name, symbol, block, tx, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(address) DO NOTHING`).run(
        // name and symbol come from an arbitrary factory call: shown on the site, so cleaned and capped here
        lc(p.address), p.kind, p.chainId, lc(p.creator), p.token ? lc(p.token) : null,
        cleanText(p.name, 64) || '(no name)', cleanText(p.symbol, 16) || '?', p.block, p.tx ?? null,
        p.createdAt ?? t, t,
      );
    },
    get(address) {
      return rowToProject(db.prepare('SELECT * FROM projects WHERE address = ?').get(lc(address)));
    },
    list({ kind = null, q = '', creator = null, includeHidden = false, limit = 24, offset = 0 } = {}) {
      const where = [];
      const args = [];
      if (kind) { where.push('kind = ?'); args.push(kind); }
      if (creator) { where.push('creator = ?'); args.push(lc(creator)); }
      if (!includeHidden) where.push('hidden = 0');
      if (q) {
        where.push('(name LIKE ? ESCAPE \'\\\' OR symbol LIKE ? ESCAPE \'\\\' OR address = ?)');
        const like = `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        args.push(like, like, lc(q));
      }
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = db.prepare(`SELECT COUNT(*) AS n FROM projects ${w}`).get(...args).n;
      const rows = db.prepare(`SELECT * FROM projects ${w} ORDER BY verified DESC, block DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
      return { total, items: rows.map(rowToProject) };
    },
    setMeta(address, meta) {
      db.prepare('UPDATE projects SET meta = ?, updated_at = ? WHERE address = ?').run(JSON.stringify(meta), nowIso(), lc(address));
    },
    addresses(kind) {
      return db.prepare('SELECT address FROM projects WHERE kind = ?').all(kind).map((r) => r.address);
    },
    setFlags(address, { hidden, verified }) {
      const p = projects.get(address);
      if (!p) return null;
      db.prepare('UPDATE projects SET hidden = ?, verified = ?, updated_at = ? WHERE address = ?')
        .run(Number(hidden ?? p.hidden), Number(verified ?? p.verified), nowIso(), lc(address));
      return projects.get(address);
    },
  };

  const whitelist = {
    /** Replace the whole draft list in one transaction. */
    replace(project, entries) {
      tx(() => {
        db.prepare('DELETE FROM whitelist WHERE project = ?').run(lc(project));
        const ins = db.prepare('INSERT INTO whitelist (project, address, amount) VALUES (?, ?, ?)');
        for (const e of entries) ins.run(lc(project), e.address, e.amount);
      });
    },
    list(project) {
      return db.prepare('SELECT address, amount FROM whitelist WHERE project = ? ORDER BY rowid').all(lc(project))
        .map((r) => ({ address: r.address, amount: r.amount }));
    },
    count(project) {
      return db.prepare('SELECT COUNT(*) AS n FROM whitelist WHERE project = ?').get(lc(project)).n;
    },
  };

  const published = {
    /** Replace the published list: the root and one proof row per wallet, in one transaction. */
    set(project, { root, proofs, count, by }) {
      tx(() => {
        db.prepare(`INSERT INTO published (project, root, count, published_by, published_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(project) DO UPDATE SET root = excluded.root, count = excluded.count,
          published_by = excluded.published_by, published_at = excluded.published_at`)
          .run(lc(project), root, count, lc(by), nowIso());
        db.prepare('DELETE FROM proofs WHERE project = ?').run(lc(project));
        const ins = db.prepare('INSERT INTO proofs (project, address, amount, proof) VALUES (?, ?, ?, ?)');
        for (const p of proofs) ins.run(lc(project), p.address, p.amount, JSON.stringify(p.proof));
      });
    },
    get(project) {
      const r = db.prepare('SELECT * FROM published WHERE project = ?').get(lc(project));
      return r ? { root: r.root, count: r.count, by: r.published_by, at: r.published_at } : null;
    },
    /** { amount, proof } for a wallet in the published list, or null. */
    proof(project, wallet) {
      const r = db.prepare('SELECT amount, proof FROM proofs WHERE project = ? AND address = ?').get(lc(project), lc(wallet));
      return r ? { amount: r.amount, proof: JSON.parse(r.proof) } : null;
    },
  };

  const sessions = {
    create({ idHash, address, csrf, expiresAt }) {
      db.prepare('INSERT INTO sessions (id_hash, address, csrf, expires_at) VALUES (?, ?, ?, ?)').run(idHash, lc(address), csrf, expiresAt);
    },
    get(idHash, now = Date.now()) {
      const r = db.prepare('SELECT * FROM sessions WHERE id_hash = ?').get(idHash);
      if (!r || r.expires_at <= now) return null;
      return { address: r.address, csrf: r.csrf, expiresAt: r.expires_at };
    },
    remove(idHash) {
      db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(idHash);
    },
    purge(now = Date.now()) {
      return Number(db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes);
    },
  };

  const audit = {
    add({ actor, action, target = null, detail = null, ip = null }) {
      db.prepare('INSERT INTO audit_log (at, actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nowIso(), lc(actor), action, target, detail == null ? null : JSON.stringify(detail), ip);
    },
    list({ limit = 100, before = Number.MAX_SAFE_INTEGER } = {}) {
      const n = Number.isSafeInteger(limit) ? Math.min(500, Math.max(1, limit)) : 100;
      const b = Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER;
      return db.prepare('SELECT * FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?').all(b, n)
        .map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
    },
  };

  // NFT owners and market listings, kept from chain events (see indexer.js). Any transfer ends a listing,
  // as in SealMarket (transferCount).
  const nfts = {
    apply(events) {
      if (!events.length) return;
      tx(() => {
        const own = db.prepare(`INSERT INTO nfts (collection, token_id, owner) VALUES (?, ?, ?)
          ON CONFLICT(collection, token_id) DO UPDATE SET owner = excluded.owner`);
        const list = db.prepare(`INSERT INTO listings (collection, token_id, seller, price, active, block) VALUES (?, ?, ?, ?, 1, ?)
          ON CONFLICT(collection, token_id) DO UPDATE SET seller = excluded.seller, price = excluded.price, active = 1, block = excluded.block`);
        const end = db.prepare('UPDATE listings SET active = 0 WHERE collection = ? AND token_id = ?');
        for (const e of events) {
          if (e.type === 'transfer') { own.run(e.collection, e.tokenId, e.to); end.run(e.collection, e.tokenId); }
          else if (e.type === 'listed') list.run(e.collection, e.tokenId, e.seller, e.price, e.block);
          else end.run(e.collection, e.tokenId);
        }
      });
    },
    ownedBy(collection, owner, limit = 500) {
      return db.prepare('SELECT token_id FROM nfts WHERE collection = ? AND owner = ? ORDER BY CAST(token_id AS INTEGER) LIMIT ?')
        .all(lc(collection), lc(owner), limit).map((r) => r.token_id);
    },
    listings(collection, limit = 200) {
      return db.prepare(`SELECT l.token_id, l.seller, l.price FROM listings l JOIN nfts n ON n.collection = l.collection AND n.token_id = l.token_id
        WHERE l.collection = ? AND l.active = 1 AND n.owner = l.seller ORDER BY CAST(l.price AS REAL), CAST(l.token_id AS INTEGER) LIMIT ?`)
        .all(lc(collection), limit).map((r) => ({ tokenId: r.token_id, seller: r.seller, price: r.price }));
    },
  };

  const tokenMeta = {
    get(collection, tokenId) {
      const r = db.prepare('SELECT * FROM token_meta WHERE collection = ? AND token_id = ?').get(lc(collection), String(tokenId));
      return r ? { uri: r.uri, name: r.name, image: r.image, error: r.error, fetchedAt: r.fetched_at } : null;
    },
    set(collection, tokenId, { uri = null, name = null, image = null, error = null }) {
      db.prepare(`INSERT INTO token_meta (collection, token_id, uri, name, image, error, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(collection, token_id) DO UPDATE SET uri = excluded.uri, name = excluded.name, image = excluded.image,
        error = excluded.error, fetched_at = excluded.fetched_at`).run(lc(collection), String(tokenId), uri, name, image, error, Date.now());
    },
    /** Forget cached metadata (after setBaseURI). */
    clear(collection) {
      db.prepare('DELETE FROM token_meta WHERE collection = ?').run(lc(collection));
    },
  };

  const kv = {
    get(key) {
      return db.prepare('SELECT value FROM kv WHERE key = ?').get(key)?.value ?? null;
    },
    set(key, value) {
      db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
    },
  };

  return { db, projects, whitelist, published, sessions, audit, kv, nfts, tokenMeta, close: () => db.close() };
}
