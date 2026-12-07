// End-to-end check on a local chain: the real contracts, the real server, real wallets.
//   1. cd contracts && npx hardhat node
//   2. cd contracts && npx hardhat run scripts/deploy.js --network localhost
//   3. npm start                     (CHAIN_ID=31337, PUBLIC_URL=http://localhost:5180)
//   4. node scripts/smoke-local.js
// Raise: create → indexed → whitelist → publish → setRoot → proof in sync → commit with the proof.
// NFT:   create → whitelist → setRoot → mint with the proof → list on the market → another wallet buys.
import { createPublicClient, createWalletClient, http, parseEther, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage } from 'viem/siwe';
import { readFileSync } from 'node:fs';
import { ABI } from '../server/chain.js';

const API = process.env.API || 'http://127.0.0.1:8787';
const RPC = process.env.RPC || 'http://127.0.0.1:8545';
const ORIGIN = process.env.PUBLIC_URL || 'http://localhost:5180';
const dep = JSON.parse(readFileSync(new URL('../contracts/deployments/31337.json', import.meta.url), 'utf8'));
// Hardhat's public test keys (accounts #0, #1, #2). Local chain only.
const creator = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const buyer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const collector = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');

const chain = { id: 31337, name: 'local', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC) });
const walletOf = (account) => createWalletClient({ account, chain, transport: http(RPC) });

const step = (s) => console.log(`- ${s}`);
const send = async (account, req) => {
  const hash = await walletOf(account).writeContract({ ...req, account });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== 'success') throw new Error(`tx failed: ${req.functionName}`);
  return rc;
};
const chainNow = async () => Number((await pub.getBlock()).timestamp);
const warp = async (seconds) => { await pub.request({ method: 'evm_increaseTime', params: [seconds] }); await pub.request({ method: 'evm_mine', params: [] }); };
const api = async (path, opts = {}) => {
  const r = await fetch(`${API}${path}`, opts);
  const body = await r.json();
  if (!body.ok) throw new Error(`${path}: ${body.error.code} ${body.error.message}`);
  return body.data;
};

async function signIn(account) {
  const nr = await fetch(`${API}/api/auth/nonce`);
  const pre = (nr.headers.get('set-cookie') || '').split(';')[0];
  const { nonce, domain } = (await nr.json()).data;
  const message = createSiweMessage({ address: account.address, chainId: 31337, domain, nonce, uri: ORIGIN, version: '1' });
  const signature = await account.signMessage({ message });
  const r = await fetch(`${API}/api/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: pre }, body: JSON.stringify({ message, signature }) });
  const { data } = await r.json();
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return (method, path, body) => api(path, {
    method, headers: { cookie, 'x-csrf-token': data.csrf, origin: ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function waitIndexed(address) {
  for (let i = 0; i < 40; i++) {
    try { return await api(`/api/projects/${address}`); } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  throw new Error(`not indexed: ${address}`);
}

async function raiseFlow(asCreator) {
  const now = await chainNow();
  const rc = await send(creator, {
    address: dep.launchFactory, abi: ABI.launchFactory, functionName: 'createRaise', value: 0n,
    args: [{
      name: 'Smoke Token', symbol: 'SMOKE', saleTokens: parseEther('1000000'), liquidityTokens: parseEther('500000'), creatorTokens: 0n,
      opensAt: BigInt(now + 600), closesAt: BigInt(now + 7200), launchWindow: 3600n,
      softCap: parseEther('1'), hardCap: parseEther('10'), publicCap: 0n, liquidityBps: 7000,
      merkleRoot: `0x${'0'.repeat(64)}`, maxFeeBps: 1000,
    }],
  });
  const raise = rc.logs.find((l) => l.address.toLowerCase() === dep.launchFactory.toLowerCase()).topics[1].replace(/^0x0{24}/, '0x');
  step(`raise created ${raise}`);
  const page = await waitIndexed(raise);
  step(`indexed: ${page.name} (${page.symbol}), on-chain hard cap ${formatEther(BigInt(page.state.hardCap))}`);

  await asCreator('PUT', `/api/projects/${raise}/whitelist`, { csv: `${buyer.address},2` });
  const { root } = await asCreator('POST', `/api/projects/${raise}/whitelist/publish`);
  let proof = await api(`/api/projects/${raise}/proof/${buyer.address}`);
  if (!proof.listed || proof.inSync) throw new Error('expected listed but not yet in sync');
  await send(creator, { address: raise, abi: ABI.raise, functionName: 'setRoot', args: [root] });
  await new Promise((r) => setTimeout(r, 1200)); // let the 1 s chain cache expire
  proof = await api(`/api/projects/${raise}/proof/${buyer.address}`);
  if (!proof.inSync) throw new Error('root on chain does not match the published one');
  step(`whitelist published and set on chain, buyer cap ${formatEther(BigInt(proof.amount))}`);

  await warp(700);
  await send(buyer, { address: raise, abi: ABI.raise, functionName: 'commit', args: [BigInt(proof.amount), proof.proof], value: parseEther('1.5') });
  const committed = await pub.readContract({ address: raise, abi: ABI.raise, functionName: 'committed', args: [buyer.address] });
  if (committed !== parseEther('1.5')) throw new Error('commit not recorded');
  step('buyer committed 1.5 with the server proof');
}

async function nftFlow(asCreator) {
  const now = await chainNow();
  const rc = await send(creator, {
    address: dep.collectionFactory, abi: ABI.collectionFactory, functionName: 'createCollection', value: 0n,
    args: [{
      name: 'Smoke Seals', symbol: 'SSEAL', baseURI: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/', maxSupply: 100n,
      whitelistPrice: parseEther('0.01'), publicPrice: parseEther('0.02'), whitelistStart: BigInt(now + 60), publicStart: 0n,
      maxPerWallet: 0, royaltyBps: 500, merkleRoot: `0x${'0'.repeat(64)}`, maxFeeBps: 1000,
    }],
  });
  const col = rc.logs.find((l) => l.address.toLowerCase() === dep.collectionFactory.toLowerCase()).topics[1].replace(/^0x0{24}/, '0x');
  step(`collection created ${col}`);
  await waitIndexed(col);
  await asCreator('PUT', `/api/projects/${col}/whitelist`, { csv: buyer.address, defaultAmount: '2' });
  const { root } = await asCreator('POST', `/api/projects/${col}/whitelist/publish`);
  await send(creator, { address: col, abi: ABI.collection, functionName: 'setRoot', args: [root] });
  const proof = await api(`/api/projects/${col}/proof/${buyer.address}`);
  await warp(120);
  await send(buyer, { address: col, abi: ABI.collection, functionName: 'mintWhitelist', args: [2n, BigInt(proof.amount), proof.proof], value: parseEther('0.02') });
  step('buyer minted 2 with the server proof');

  await send(buyer, { address: col, abi: ABI.collection, functionName: 'setApprovalForAll', args: [dep.market, true] });
  await send(buyer, { address: dep.market, abi: ABI.market, functionName: 'list', args: [col, 1n, parseEther('0.5')] });
  await send(collector, { address: dep.market, abi: ABI.market, functionName: 'buy', args: [col, 1n], value: parseEther('0.5') });
  const owner = await pub.readContract({ address: col, abi: ABI.collection, functionName: 'ownerOf', args: [1n] });
  if (owner.toLowerCase() !== collector.address.toLowerCase()) throw new Error('market sale failed');
  step('listed on the market and bought by another wallet');
}

const asCreator = await signIn(creator);
step(`creator signed in (${creator.address})`);
await raiseFlow(asCreator);
await nftFlow(asCreator);
console.log('SMOKE OK');
