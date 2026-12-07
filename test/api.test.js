import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSiweMessage } from 'viem/siwe';
import { setup, signIn, getNonce, wallet, RAISE, COLLECTION, ORIGIN } from './helpers.js';

const json = (r) => r.json();
const A = '0x1111111111111111111111111111111111111111';

test('sign-in: real signature opens a session; nonce once only; domain, chain and signature are checked', async () => {
  const { base } = setup();
  const b = await base;
  const s = await signIn(b, 'creator');
  assert.equal(s.status, 200);
  assert.equal(s.body.data.address, s.address);
  assert.match(s.cookie, /^sealpad_sid=[a-f0-9]{64}$/);
  const me = await json(await s.call('GET', '/api/auth/me'));
  assert.equal(me.data.address, s.address);

  // replaying the same signed message: the nonce is spent
  const replay = await fetch(`${b}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: s.pre }, body: JSON.stringify({ message: s.message, signature: s.signature }) });
  assert.equal((await replay.json()).error.code, 'bad_nonce');

  assert.equal((await signIn(b, 'creator', { domain: 'evil.example' })).body.error.code, 'bad_message');
  assert.equal((await signIn(b, 'creator', { chainId: 56 })).body.error.code, 'wrong_chain');

  // a message for one wallet signed by another
  const n1 = await getNonce(b);
  const message = createSiweMessage({ address: wallet('creator').address, chainId: 31337, domain: 'localhost:5180', nonce: n1.nonce, uri: ORIGIN, version: '1' });
  const signature = await wallet('other').signMessage({ message });
  const forged = await fetch(`${b}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: n1.pre }, body: JSON.stringify({ message, signature }) });
  assert.equal((await forged.json()).error.code, 'bad_signature');

  // a nonce fetched by another browser (phishing page) does not sign in here
  const n2 = await getNonce(b);
  const m2 = createSiweMessage({ address: wallet('creator').address, chainId: 31337, domain: 'localhost:5180', nonce: n2.nonce, uri: ORIGIN, version: '1' });
  const sig2 = await wallet('creator').signMessage({ message: m2 });
  const elsewhere = await fetch(`${b}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: m2, signature: sig2 }) });
  assert.equal((await elsewhere.json()).error.code, 'bad_nonce');

  // a URI that parses as a URI but not as a URL is refused, and the server stays up
  const odd = await signIn(b, 'creator', { uri: 'a://b:c' });
  assert.equal(odd.body.error.code, 'bad_message');
  assert.equal((await fetch(`${b}/api/health`)).status, 200);

  assert.equal((await s.call('POST', '/api/auth/logout')).status, 200);
  assert.equal((await json(await s.call('GET', '/api/auth/me'))).data, null);
});

test('writes need the CSRF token and come only from the site origin', async () => {
  const { base } = setup();
  const s = await signIn(await base, 'creator');
  let r = await s.call('PUT', `/api/projects/${RAISE}/meta`, { description: 'x' }, { 'x-csrf-token': 'wrong' });
  assert.equal(r.status, 403);
  r = await s.call('PUT', `/api/projects/${RAISE}/meta`, { description: 'x' }, { origin: 'https://evil.example' });
  assert.equal((await r.json()).error.code, 'origin_rejected');
  r = await fetch(`${await base}/api/projects/${RAISE}/meta`, { method: 'PUT' });
  assert.equal(r.status, 401);
});

test('projects: list, search, page; meta only by the manager and validated', async () => {
  const { base } = setup();
  const b = await base;
  let r = await json(await fetch(`${b}/api/projects?kind=raise`));
  assert.equal(r.meta.total, 1);
  assert.equal(r.data[0].symbol, 'SEAL');
  r = await json(await fetch(`${b}/api/projects?q=seals`));
  assert.deepEqual(r.data.map((p) => p.kind), ['collection']);
  r = await json(await fetch(`${b}/api/projects?q=%25`));
  assert.equal(r.meta.total, 0, 'LIKE wildcards are escaped');

  const other = await signIn(b, 'other');
  assert.equal((await other.call('PUT', `/api/projects/${RAISE}/meta`, { description: 'hi' })).status, 403);
  const s = await signIn(b, 'creator');
  r = await s.call('PUT', `/api/projects/${RAISE}/meta`, { website: 'javascript:alert(1)', image: 'data:image/png;base64,xx' });
  const bad = await r.json();
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(bad.error.fields).sort(), ['image', 'website']);
  r = await json(await s.call('PUT', `/api/projects/${RAISE}/meta`, {
    description: 'A fair launch.\u0007', website: 'https://seal.example', image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/logo.png',
    x: '@sealpad', telegram: 'https://t.me/sealpad', extra: 'ignored',
  }));
  assert.equal(r.data.meta.description, 'A fair launch.');
  assert.equal(r.data.meta.x, 'sealpad');
  assert.equal(r.data.meta.extra, undefined);
  assert.equal((await json(await fetch(`${b}/api/projects/0xnope`))).error.code, 'bad_address');
  assert.equal((await fetch(`${b}/api/projects/0x${'9'.repeat(40)}`)).status, 404);
});

test('whitelist: draft, publish, proof; in sync only once the root is on chain', async () => {
  const { base, chain } = setup();
  const b = await base;
  const s = await signIn(b, 'creator');
  const buyer = wallet('buyer').address;

  let r = await s.call('PUT', `/api/projects/${RAISE}/whitelist`, { csv: `address,amount\n${buyer},0.5\nnope,1` });
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).error.lines.map((l) => l.line), [3]);
  r = await json(await s.call('PUT', `/api/projects/${RAISE}/whitelist`, { csv: `${buyer},0.5\n${A},2` }));
  assert.equal(r.data.count, 2);
  const stranger = await signIn(b, 'other');
  assert.equal((await stranger.call('GET', `/api/projects/${RAISE}/whitelist`)).status, 403, 'drafts are only for the manager');

  let proof = await json(await fetch(`${b}/api/projects/${RAISE}/proof/${buyer}`));
  assert.equal(proof.data.listed, false, 'drafts are private until published');

  const pub = await json(await s.call('POST', `/api/projects/${RAISE}/whitelist/publish`));
  assert.match(pub.data.root, /^0x[0-9a-f]{64}$/);
  proof = await json(await fetch(`${b}/api/projects/${RAISE}/proof/${buyer.toLowerCase()}`));
  assert.equal(proof.data.listed, true);
  assert.equal(proof.data.amount, '500000000000000000');
  assert.equal(proof.data.inSync, false, 'setRoot not sent yet');

  chain.roots[RAISE] = pub.data.root; // the manager's wallet sent setRoot
  proof = await json(await fetch(`${b}/api/projects/${RAISE}/proof/${buyer}`));
  assert.equal(proof.data.inSync, true);
  const page = await json(await fetch(`${b}/api/projects/${RAISE}`));
  assert.deepEqual([page.data.whitelist.inSync, page.data.whitelist.published.count, page.data.whitelist.draftCount], [true, 2, 2]);
  assert.equal((await json(await fetch(`${b}/api/projects/${RAISE}/proof/${A.replace('1', '2')}`))).data.listed, false);

  // collections: whole numbers
  r = await s.call('PUT', `/api/projects/${COLLECTION}/whitelist`, { entries: [{ address: buyer, amount: '0.5' }] });
  assert.equal(r.status, 400);
  r = await json(await s.call('PUT', `/api/projects/${COLLECTION}/whitelist`, { csv: buyer, defaultAmount: '2' }));
  assert.equal(r.data.count, 1);
  assert.equal((await s.call('POST', `/api/projects/${COLLECTION}/whitelist/publish`)).status, 200);
});

test('a transferred collection is managed by its new owner', async () => {
  const { base, chain } = setup();
  const b = await base;
  chain.managers[COLLECTION] = wallet('other').address.toLowerCase();
  const creator = await signIn(b, 'creator');
  assert.equal((await creator.call('PUT', `/api/projects/${COLLECTION}/meta`, { description: 'x' })).status, 403);
  const owner = await signIn(b, 'other');
  assert.equal((await owner.call('PUT', `/api/projects/${COLLECTION}/meta`, { description: 'x' })).status, 200);
});

test('admin: only listed wallets; hide removes a project from lists and pages; every action is logged', async () => {
  const { base } = setup();
  const b = await base;
  const user = await signIn(b, 'other');
  assert.equal((await user.call('GET', '/api/admin/projects')).status, 403);
  const admin = await signIn(b, 'admin');
  assert.equal((await json(await admin.call('GET', '/api/config'))).data.admin, true);
  let r = await admin.call('POST', `/api/admin/projects/${RAISE}`, { hidden: 'yes' });
  assert.equal(r.status, 400);
  r = await json(await admin.call('POST', `/api/admin/projects/${RAISE}`, { hidden: true }));
  assert.equal(r.data.hidden, true);
  assert.equal((await json(await fetch(`${b}/api/projects`))).meta.total, 1);
  assert.equal((await fetch(`${b}/api/projects/${RAISE}`)).status, 404);
  assert.equal((await admin.call('GET', `/api/projects/${RAISE}`)).status, 200, 'admins still see it');
  const creator = await signIn(b, 'creator');
  assert.equal((await creator.call('GET', `/api/projects/${RAISE}`)).status, 200, 'and so does its creator');
  assert.equal((await json(await creator.call('GET', '/api/projects?mine=1'))).meta.total, 2);

  await admin.call('POST', `/api/admin/projects/${COLLECTION}`, { verified: true });
  const list = await json(await fetch(`${b}/api/projects`));
  assert.equal(list.data[0].verified, true);
  const log = await json(await admin.call('GET', '/api/admin/log'));
  assert.deepEqual(log.data.map((x) => x.action), ['admin.flags', 'admin.flags']);
  assert.deepEqual(log.data[1].detail.hidden, [false, true]);
});

test('unknown API routes and bad JSON get the standard error shape', async () => {
  const { base } = setup();
  const b = await base;
  assert.deepEqual(await json(await fetch(`${b}/api/nope`)), { ok: false, error: { code: 'not_found', message: 'No such API route.' } });
  const s = await signIn(b, 'creator');
  const r = await fetch(`${b}/api/projects/${RAISE}/meta`, { method: 'PUT', headers: { cookie: s.cookie, 'x-csrf-token': s.csrf, 'content-type': 'application/json' }, body: '{bad' });
  assert.equal((await r.json()).error.code, 'bad_json');
});

test('hardening: odd paging and limits, hidden characters in names, whitelist cooldown', async () => {
  const { base, store } = setup({ cooldownMs: 60_000 });
  const b = await base;
  for (const p of ['1e308', '1.01', '-3', 'x']) assert.equal((await fetch(`${b}/api/projects?page=${p}`)).status, 200, p);
  store.projects.upsert({ address: `0x${'d'.repeat(40)}`, kind: 'raise', chainId: 31337, creator: `0x${'c'.repeat(40)}`, name: 'Safe\u202eTOKEN\u200b', symbol: 'S\u0007YM', block: 1 });
  const p = store.projects.get(`0x${'d'.repeat(40)}`);
  assert.deepEqual([p.name, p.symbol], ['SafeTOKEN', 'SYM']);

  const admin = await signIn(b, 'admin');
  for (let i = 0; i < 3; i++) await admin.call('POST', `/api/admin/projects/${RAISE}`, { verified: i % 2 === 0 });
  assert.equal((await (await admin.call('GET', '/api/admin/log?limit=-1')).json()).data.length, 1, 'limit is clamped to 1..500');

  const s = await signIn(b, 'creator');
  const buyer = wallet('buyer').address;
  assert.equal((await s.call('PUT', `/api/projects/${RAISE}/whitelist`, { csv: `${buyer},1` })).status, 200);
  const again = await s.call('PUT', `/api/projects/${RAISE}/whitelist`, { csv: `${buyer},2` });
  assert.equal(again.status, 429);
  assert.equal((await again.json()).error.code, 'too_fast');
});
