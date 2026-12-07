// End-to-end on BSC testnet with real tBNB and the real PancakeSwap testnet router. Takes ~6 minutes (real time).
//   needs contracts/.env.testnet with DEPLOYER_KEY (funded) and BUYER_KEY, and the server running with CHAIN_ID=97.
//   node scripts/smoke-testnet.js
import { createPublicClient, createWalletClient, http, parseEther, formatEther, parseAbi, zeroHash, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage } from 'viem/siwe';
import { readFileSync } from 'node:fs';
import { ABI } from '../server/chain.js';

const API = process.env.API || 'http://127.0.0.1:8787';
const ORIGIN = process.env.PUBLIC_URL || 'http://localhost:5180';
const RPC = process.env.RPC || 'https://bsc-testnet-rpc.publicnode.com';
const env = readFileSync(new URL('../contracts/.env.testnet', import.meta.url), 'utf8');
const key = (name) => /^\w+=(0x[0-9a-fA-F]{64})/m.exec(env.split('\n').find((l) => l.startsWith(`${name}=`)) || '')?.[1];
const creator = privateKeyToAccount(key('DEPLOYER_KEY'));
const buyer = privateKeyToAccount(key('BUYER_KEY'));
const dep = JSON.parse(readFileSync(new URL('../contracts/deployments/97.json', import.meta.url), 'utf8'));

const chain = { id: 97, name: 'bscTestnet', nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
const wallet = (account) => createWalletClient({ account, chain, transport: http(RPC, { retryCount: 3 }) });
const step = (s) => console.log(`${new Date().toISOString().slice(11, 19)}  ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(account, req) {
  const hash = await wallet(account).writeContract({ ...req, account });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== 'success') throw new Error(`tx failed: ${req.functionName} ${hash}`);
  return rc;
}
const chainNow = async () => Number((await pub.getBlock()).timestamp);
async function waitUntil(ts) { while ((await chainNow()) < ts) await sleep(4000); }

async function api(path, opts = {}) {
  const r = await fetch(`${API}${path}`, opts);
  const body = await r.json();
  if (!body.ok) throw new Error(`${path}: ${body.error.code} ${body.error.message}`);
  return body.data;
}
async function signIn(account) {
  const nr = await fetch(`${API}/api/auth/nonce`);
  const pre = (nr.headers.get('set-cookie') || '').split(';')[0];
  const { nonce, domain } = (await nr.json()).data;
  const message = createSiweMessage({ address: account.address, chainId: 97, domain, nonce, uri: ORIGIN, version: '1' });
  const signature = await account.signMessage({ message });
  const r = await fetch(`${API}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: pre }, body: JSON.stringify({ message, signature }) });
  const { data } = await r.json();
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return (method, path, body) => api(path, { method, headers: { cookie, 'x-csrf-token': data.csrf, origin: ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
async function waitIndexed(address) {
  for (let i = 0; i < 60; i++) { try { return await api(`/api/projects/${address}`); } catch { await sleep(3000); } }
  throw new Error(`not indexed: ${address}`);
}
async function waitProofInSync(address, who) {
  for (let i = 0; i < 30; i++) { const p = await api(`/api/projects/${address}/proof/${who}`); if (p.inSync) return p; await sleep(3000); }
  throw new Error('root never in sync');
}

// ---------------------------------------------------------------- fund the buyer
const bal = await pub.getBalance({ address: buyer.address });
if (bal < parseEther('0.06')) {
  const hash = await wallet(creator).sendTransaction({ account: creator, to: buyer.address, value: parseEther('0.08') });
  await pub.waitForTransactionReceipt({ hash });
  step(`buyer ${buyer.address} funded with 0.08 tBNB`);
}
const asCreator = await signIn(creator);
step(`creator signed in ${creator.address}`);

// ---------------------------------------------------------------- raise
const t0 = await chainNow();
const rc = await send(creator, {
  address: dep.launchFactory, abi: ABI.launchFactory, functionName: 'createRaise', value: 0n,
  args: [{
    name: 'Sealpad Testnet Ink', symbol: 'TINK', saleTokens: parseEther('1000000'), liquidityTokens: parseEther('500000'), creatorTokens: parseEther('100000'),
    opensAt: BigInt(t0 + 90), closesAt: BigInt(t0 + 300), launchWindow: 3600n,
    softCap: parseEther('0.1'), hardCap: parseEther('0.15'), publicCap: 0n, liquidityBps: 7000, merkleRoot: zeroHash, maxFeeBps: 1000,
  }],
});
const [created] = parseEventLogs({ abi: ABI.launchFactory, logs: rc.logs, eventName: 'RaiseCreated' });
const raise = created.args.raise;
step(`raise ${raise} token ${created.args.token}`);
await waitIndexed(raise);
step('indexed by the server');
await asCreator('PUT', `/api/projects/${raise}/whitelist`, { csv: `${creator.address},0.1\n${buyer.address},0.05` });
const { root } = await asCreator('POST', `/api/projects/${raise}/whitelist/publish`);
await send(creator, { address: raise, abi: ABI.raise, functionName: 'setRoot', args: [root] });
const pc = await waitProofInSync(raise, creator.address);
const pb = await waitProofInSync(raise, buyer.address);
step('whitelist published and sealed on chain');
await waitUntil(t0 + 95);
await send(creator, { address: raise, abi: ABI.raise, functionName: 'commit', args: [BigInt(pc.amount), pc.proof], value: parseEther('0.08') });
await send(buyer, { address: raise, abi: ABI.raise, functionName: 'commit', args: [BigInt(pb.amount), pb.proof], value: parseEther('0.05') });
step('committed 0.08 + 0.05 tBNB');

// ---------------------------------------------------------------- NFT collection (while the raise runs)
const t1 = await chainNow();
const rc2 = await send(creator, {
  address: dep.collectionFactory, abi: ABI.collectionFactory, functionName: 'createCollection', value: 0n,
  args: [{
    name: 'Sealpad Testnet Seals', symbol: 'TSEAL', baseURI: '', maxSupply: 50n, whitelistPrice: parseEther('0.001'), publicPrice: 0n,
    whitelistStart: BigInt(t1 + 20), publicStart: 0n, maxPerWallet: 0, royaltyBps: 500, merkleRoot: zeroHash, maxFeeBps: 1000,
  }],
});
const [cc] = parseEventLogs({ abi: ABI.collectionFactory, logs: rc2.logs, eventName: 'CollectionCreated' });
const col = cc.args.collection;
step(`collection ${col}`);
await waitIndexed(col);
await asCreator('PUT', `/api/projects/${col}/whitelist`, { csv: buyer.address, defaultAmount: '2' });
const { root: croot } = await asCreator('POST', `/api/projects/${col}/whitelist/publish`);
await send(creator, { address: col, abi: ABI.collection, functionName: 'setRoot', args: [croot] });
const np = await waitProofInSync(col, buyer.address);
await waitUntil(t1 + 25);
await send(buyer, { address: col, abi: ABI.collection, functionName: 'mintWhitelist', args: [2n, BigInt(np.amount), np.proof], value: parseEther('0.002') });
await send(buyer, { address: col, abi: ABI.collection, functionName: 'setApprovalForAll', args: [dep.market, true] });
await send(buyer, { address: dep.market, abi: ABI.market, functionName: 'list', args: [col, 1n, parseEther('0.002')] });
step('minted 2, approved the market, listed #1');
for (let i = 0; i < 20; i++) { const l = await api(`/api/projects/${col}/listings`); if (l.length) { step(`server index sees the listing: #${l[0].tokenId} at ${formatEther(BigInt(l[0].price))}`); break; } await sleep(3000); }
await send(creator, { address: dep.market, abi: ABI.market, functionName: 'buy', args: [col, 1n], value: parseEther('0.002') });
step('creator bought #1 on the market');
for (let i = 0; i < 20; i++) { const n = await api(`/api/projects/${col}/nfts?owner=${creator.address}`); if (n.length) { step(`server index: creator owns #${n.map((x) => x.tokenId).join(', ')}`); break; } await sleep(3000); }

// ---------------------------------------------------------------- settle, launch on PancakeSwap testnet, claim
step('waiting for the raise to close…');
await waitUntil(t0 + 305);
await send(buyer, { address: raise, abi: ABI.raise, functionName: 'finalize' });
const ok = await pub.readContract({ address: raise, abi: ABI.raise, functionName: 'successful' });
step(`settled: ${ok ? 'funded' : 'failed'}`);
await send(buyer, { address: raise, abi: ABI.raise, functionName: 'launch' });
const pair = await pub.readContract({ address: raise, abi: ABI.raise, functionName: 'pair' });
const [r0, r1] = await pub.readContract({ address: pair, abi: parseAbi(['function getReserves() view returns (uint112, uint112, uint32)']), functionName: 'getReserves' });
step(`launched: PancakeSwap pair ${pair}, reserves ${formatEther(r0)} / ${formatEther(r1)}`);
await send(creator, { address: raise, abi: ABI.raise, functionName: 'claim' });
await send(buyer, { address: raise, abi: ABI.raise, functionName: 'claim' });
const tok = parseAbi(['function balanceOf(address) view returns (uint256)']);
step(`claimed: creator ${formatEther(await pub.readContract({ address: created.args.token, abi: tok, functionName: 'balanceOf', args: [creator.address] }))} TINK, buyer ${formatEther(await pub.readContract({ address: created.args.token, abi: tok, functionName: 'balanceOf', args: [buyer.address] }))} TINK`);
console.log(JSON.stringify({ raise, token: created.args.token, pair, collection: col }));
console.log('TESTNET SMOKE OK');
