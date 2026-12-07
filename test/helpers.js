// Test fixtures: an in-memory store, a fake chain, real wallet signatures (viem test keys).
import { after } from 'node:test';
import { privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage } from 'viem/siwe';
import { openStore } from '../server/store.js';
import { createApp } from '../server/app.js';
import { limitsFromEnv } from '../server/rate-limit.js';

export const ORIGIN = 'http://localhost:5180';
// Well-known Hardhat test keys (public, worthless). Never use them on a real network.
export const KEYS = {
  creator: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  buyer: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  admin: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  other: '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
};
export const wallet = (k) => privateKeyToAccount(KEYS[k]);

export const RAISE = '0x00000000000000000000000000000000000000a1';
export const COLLECTION = '0x00000000000000000000000000000000000000c1';
export const ZERO_ROOT = `0x${'0'.repeat(64)}`;

/** A chain stand-in: roots and managers can be changed by the test. */
export function fakeChain() {
  const roots = {};
  const managers = { [RAISE]: wallet('creator').address.toLowerCase(), [COLLECTION]: wallet('creator').address.toLowerCase() };
  const logs = [];
  return {
    chainId: 31337,
    roots, managers, logs,
    head: 100,
    async latestBlock() { return this.head; },
    async factoryLogs(from, to) { return logs.filter((l) => l.block >= from && l.block <= to); },
    async readRaise(a) { return { merkleRoot: roots[a] ?? ZERO_ROOT, hardCap: '10000000000000000000', totalCommitted: '0' }; },
    async readCollection(a) { return { merkleRoot: roots[a] ?? ZERO_ROOT, maxSupply: '100', totalSupply: '0' }; },
    async managerOf(p) { return managers[p.address]; },
  };
}

export function setup({ admins = [wallet('admin').address], cooldownMs = 0 } = {}) {
  const store = openStore(':memory:');
  const chain = fakeChain();
  const config = {
    chainId: 31337, publicUrl: ORIGIN, adminAddresses: admins, trustProxy: null, cacheMs: 0,
    limits: { ...limitsFromEnv({}), apiRpm: 100_000, apiBurst: 100_000 },
    deployments: { launchFactory: '0x' + '1'.repeat(40), collectionFactory: '0x' + '2'.repeat(40), market: '0x' + '3'.repeat(40) },
    distDir: null, whitelistCooldownMs: cooldownMs,
  };
  store.projects.upsert({ address: RAISE, kind: 'raise', chainId: 31337, creator: wallet('creator').address, token: '0x' + 'b'.repeat(40), name: 'Seal Token', symbol: 'SEAL', block: 10 });
  store.projects.upsert({ address: COLLECTION, kind: 'collection', chainId: 31337, creator: wallet('creator').address, name: 'Seals', symbol: 'SLS', block: 11 });
  const app = createApp({ store, chain, config, log() {} });
  const server = app.listen(0);
  after(() => { server.close(); store.close(); });
  const base = new Promise((r) => server.once('listening', () => r(`http://127.0.0.1:${server.address().port}`)));
  return { store, chain, config, base };
}

/** Signs in with a test wallet. Returns { cookie, csrf, address, call(method, path, body) }. */
/** A nonce and the pre-login cookie it is bound to. */
export async function getNonce(base) {
  const r = await fetch(`${base}/api/auth/nonce`);
  const pre = (r.headers.get('set-cookie') || '').split(';')[0];
  return { nonce: (await r.json()).data.nonce, pre };
}

export async function signIn(base, key, { domain = 'localhost:5180', chainId = 31337, uri = ORIGIN } = {}) {
  const acct = wallet(key);
  const { nonce, pre } = await getNonce(base);
  const message = createSiweMessage({ address: acct.address, chainId, domain, nonce, uri, version: '1', statement: 'Sign in to Sealpad.' });
  const signature = await acct.signMessage({ message });
  const r = await fetch(`${base}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: pre }, body: JSON.stringify({ message, signature }) });
  const body = await r.json();
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const call = (method, p, b, extra = {}) => fetch(`${base}${p}`, {
    method,
    headers: { cookie, 'x-csrf-token': body.data?.csrf ?? '', ...(b ? { 'content-type': 'application/json' } : {}), ...extra },
    body: b ? JSON.stringify(b) : undefined,
  });
  return { status: r.status, body, cookie, csrf: body.data?.csrf, address: acct.address.toLowerCase(), call, message, signature, pre };
}
