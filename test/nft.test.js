import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../server/store.js';
import { createMetaFetcher, isPrivateIp } from '../server/nftmeta.js';
import { setup, COLLECTION, RAISE, wallet } from './helpers.js';

const json = (r) => r.json();
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40);
const col = COLLECTION;

/** A fetch stand-in: url → { status, body, headers }. */
function fakeFetch(routes) {
  return async (url) => {
    const r = routes[url];
    if (!r) return new Response('nope', { status: 404 });
    return new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers ?? {} });
  };
}

test('private and special addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700::1111']) assert.equal(isPrivateIp(ip), false, ip);
});

test('metadata: ipfs via gateway, https, inline data; SSRF, redirects, size and junk images refused', async () => {
  const store = openStore(':memory:');
  const uris = {
    1: 'ipfs://bafyabc/1', 2: 'https://meta.example/2.json', 3: 'data:application/json;base64,' + Buffer.from('{"name":"Three","image":"ipfs://bafyimg"}').toString('base64'),
    4: 'https://internal.example/4', 5: 'https://redirect.example/5', 6: 'https://big.example/6', 7: 'http://plain.example/7', 8: 'https://meta.example/8.json',
  };
  const chain = { tokenURI: async (c, id) => uris[id] };
  const routes = {
    'https://gw.example/ipfs/bafyabc/1': { body: '{"name":"One","image":"https://img.example/1.png"}' },
    'https://meta.example/2.json': { body: '{"name":"Two\\u202e","image":"ipfs://bafy2"}' },
    'https://redirect.example/5': { status: 302, headers: { location: 'http://127.0.0.1/' } },
    'https://big.example/6': { body: 'x'.repeat(300_000) },
    'https://meta.example/8.json': { body: '{"name":"Eight","image":"javascript:alert(1)"}' },
  };
  const lookup = async (host) => (host === 'internal.example' ? [{ address: '10.0.0.5' }] : [{ address: '93.184.216.34' }]);
  const m = createMetaFetcher({ store, chain, gateway: 'https://gw.example/ipfs/', fetchImpl: fakeFetch(routes), lookup });

  assert.deepEqual(await m.get(col, '1').then((x) => [x.name, x.image]), ['One', 'https://img.example/1.png']);
  assert.deepEqual(await m.get(col, '2').then((x) => [x.name, x.image]), ['Two', 'ipfs://bafy2'], 'hidden characters stripped');
  assert.deepEqual(await m.get(col, '3').then((x) => [x.name, x.image]), ['Three', 'ipfs://bafyimg']);
  assert.match((await m.get(col, '4')).error, /private/);
  assert.match((await m.get(col, '5')).error, /redirect/);
  assert.match((await m.get(col, '6')).error, /too large/);
  assert.match((await m.get(col, '7')).error, /unsupported/);
  assert.equal((await m.get(col, '8')).image, null, 'only https or ipfs images');
  // cached: a second read does not fetch again
  chain.tokenURI = async () => { throw new Error('should not be called'); };
  assert.equal((await m.get(col, '1')).name, 'One');
  store.close();
});

test('index: owners follow transfers; any transfer, sale or cancel ends a listing; only seller-owned listings show', () => {
  const store = openStore(':memory:');
  const ev = (type, tokenId, extra = {}) => ({ type, collection: col, tokenId: String(tokenId), block: 1, logIndex: 0, ...extra });
  store.nfts.apply([ev('transfer', 1, { to: A }), ev('transfer', 2, { to: A }), ev('transfer', 3, { to: B })]);
  store.nfts.apply([ev('listed', 1, { seller: A, price: '500' }), ev('listed', 2, { seller: A, price: '100' }), ev('listed', 3, { seller: B, price: '900' })]);
  assert.deepEqual(store.nfts.listings(col).map((l) => l.tokenId), ['2', '1', '3'], 'cheapest first');
  store.nfts.apply([ev('transfer', 2, { to: B })]); // moved: listing ends even if it comes back
  store.nfts.apply([ev('transfer', 2, { to: A })]);
  store.nfts.apply([ev('cancelled', 3)]);
  store.nfts.apply([ev('listed', 1, { seller: A, price: '400' })]); // re-priced
  assert.deepEqual(store.nfts.listings(col).map((l) => [l.tokenId, l.price]), [['1', '400']]);
  store.nfts.apply([ev('sold', 1, { price: '400' }), ev('transfer', 1, { to: B })]);
  assert.deepEqual(store.nfts.listings(col), []);
  assert.deepEqual(store.nfts.ownedBy(col, A), ['2']);
  assert.deepEqual(store.nfts.ownedBy(col, B.toUpperCase().replace('0X', '0x')), ['1', '3']);
  store.close();
});

test('API: a wallet’s NFTs and live listings with metadata; listings re-checked on chain', async () => {
  const { base, store, chain } = setup();
  const b = await base;
  const owner = wallet('buyer').address.toLowerCase();
  chain.tokenURI = async (c, id) => `data:application/json,${encodeURIComponent(JSON.stringify({ name: `Seal #${id}`, image: `ipfs://bafy/${id}.png` }))}`;
  chain.liveListings = async (c, ids) => ids.map((id) => id !== '3');
  const ev = (type, tokenId, extra = {}) => ({ type, collection: col, tokenId: String(tokenId), block: 1, logIndex: 0, ...extra });
  store.nfts.apply([1, 2, 3].map((i) => ev('transfer', i, { to: owner })));
  store.nfts.apply([ev('listed', 2, { seller: owner, price: '10' }), ev('listed', 3, { seller: owner, price: '20' })]);

  const nfts = await json(await fetch(`${b}/api/projects/${col}/nfts?owner=${owner}`));
  assert.deepEqual(nfts.data.map((n) => [n.tokenId, n.name, n.image]), [['1', 'Seal #1', 'ipfs://bafy/1.png'], ['2', 'Seal #2', 'ipfs://bafy/2.png'], ['3', 'Seal #3', 'ipfs://bafy/3.png']]);
  const listings = await json(await fetch(`${b}/api/projects/${col}/listings`));
  assert.deepEqual(listings.data.map((l) => [l.tokenId, l.price, l.name]), [['2', '10', 'Seal #2']], 'token 3 lost its approval on chain');

  assert.equal((await fetch(`${b}/api/projects/${col}/nfts?owner=nope`)).status, 400);
  assert.equal((await fetch(`${b}/api/projects/${RAISE}/listings`)).status, 400);
});
