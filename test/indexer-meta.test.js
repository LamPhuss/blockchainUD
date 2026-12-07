import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../server/store.js';
import { createIndexer } from '../server/indexer.js';
import { cleanMeta } from '../server/meta.js';
import { fakeChain } from './helpers.js';

const ev = (n, block, kind = 'raise') => ({
  kind, address: `0x${String(n).padStart(40, '0')}`, token: kind === 'raise' ? `0x${'b'.repeat(40)}` : null,
  creator: `0x${'c'.repeat(40)}`, name: `P${n}`, symbol: `S${n}`, block, tx: `0x${'e'.repeat(64)}`, logIndex: 0,
});

test('indexer: reads in chunks from the deploy block, remembers its place, keeps creator edits', async () => {
  const store = openStore(':memory:');
  const chain = fakeChain();
  chain.head = 250;
  chain.logs.push(ev(1, 50), ev(2, 120, 'collection'), ev(3, 249));
  const calls = [];
  const real = chain.factoryLogs.bind(chain);
  chain.factoryLogs = (f, t) => { calls.push([f, t]); return real(f, t); };
  const idx = createIndexer({ chain, store, fromBlock: 40, chunk: 100, log() {} });
  assert.equal(await idx.poll(), 3);
  assert.deepEqual(calls, [[40, 139], [140, 239], [240, 250]]);
  assert.equal(store.kv.get('indexer:31337:block'), '250');

  store.projects.setMeta(ev(1).address, { description: 'mine' });
  chain.head = 300;
  chain.logs.push(ev(4, 280), ev(1, 290)); // a duplicate never overwrites
  assert.equal(await idx.poll(), 2);
  assert.equal(store.projects.get(ev(1).address).meta.description, 'mine');
  assert.equal(store.projects.list({ limit: 10 }).total, 4);
  store.close();
});

test('indexer: an RPC error leaves the cursor where it was', async () => {
  const store = openStore(':memory:');
  const chain = fakeChain();
  chain.factoryLogs = async () => { throw new Error('rpc down'); };
  const idx = createIndexer({ chain, store, fromBlock: 0, chunk: 1000, log() {} });
  await assert.rejects(idx.poll(), /rpc down/);
  assert.equal(store.kv.get('indexer:31337:block'), null);
  store.close();
});

test('meta: https only (ipfs for images), lengths, handles, known fields only', () => {
  assert.deepEqual(cleanMeta({ website: 'http://x.example' }).errors, { website: 'link must start with https://' });
  assert.ok(cleanMeta({ website: 'https://user:pw@x.example' }).errors.website);
  assert.ok(cleanMeta({ telegram: 'https://evil.example/t.me' }).errors.telegram);
  assert.ok(cleanMeta({ description: 'x'.repeat(2001) }).errors.description);
  assert.ok(cleanMeta({ x: 'not a handle!' }).errors.x);
  assert.deepEqual(cleanMeta({ x: 'https://x.com/sealpad/', discord: 'https://discord.gg/abc', nope: 1 }).meta, { x: 'sealpad', discord: 'https://discord.gg/abc' });
  assert.deepEqual(cleanMeta(null).meta, {});
  assert.deepEqual(cleanMeta({ image: '' }).meta, {});
});
