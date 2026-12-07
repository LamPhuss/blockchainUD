// Server settings from the environment, checked at startup so a bad deploy fails loudly instead of halfway.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAddress } from 'viem';
import { NETWORKS } from '../shared/networks.js';
import { limitsFromEnv } from './rate-limit.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDeployments(chainId, env) {
  const fromEnv = {
    launchFactory: env.LAUNCH_FACTORY, collectionFactory: env.COLLECTION_FACTORY, market: env.MARKET,
    fromBlock: env.FROM_BLOCK != null ? Number(env.FROM_BLOCK) : undefined,
  };
  const file = path.join(ROOT, 'contracts', 'deployments', `${chainId}.json`);
  const fromFile = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const d = { ...fromFile, ...Object.fromEntries(Object.entries(fromEnv).filter(([, v]) => v !== undefined)) };
  for (const k of ['launchFactory', 'collectionFactory', 'market']) {
    if (!isAddress(String(d[k]), { strict: false })) {
      throw new Error(`Missing contract address ${k} for chain ${chainId}: deploy (contracts/scripts/deploy.js) or set it in the environment.`);
    }
  }
  return { launchFactory: d.launchFactory, collectionFactory: d.collectionFactory, market: d.market, router: d.router ?? null, fromBlock: d.fromBlock ?? 0 };
}

export function loadConfig(env = process.env) {
  const chainId = Number(env.CHAIN_ID || 31337);
  if (!NETWORKS[chainId]) throw new Error(`CHAIN_ID ${chainId} is not supported (31337, 97, 56).`);
  const production = env.NODE_ENV === 'production';
  const publicUrl = String(env.PUBLIC_URL || (production ? '' : 'http://localhost:5180')).replace(/\/$/, '');
  if (!/^https?:\/\/[^/]+$/.test(publicUrl)) throw new Error('PUBLIC_URL must be the site origin, like https://sealpad.xyz');
  if (production && !publicUrl.startsWith('https://')) throw new Error('PUBLIC_URL must use https in production.');
  const adminAddresses = String(env.ADMIN_ADDRESSES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const bad = adminAddresses.find((a) => !isAddress(a, { strict: false }));
  if (bad) throw new Error(`ADMIN_ADDRESSES: not an address: ${bad}`);
  return {
    chainId,
    rpcUrl: env.RPC_URL || NETWORKS[chainId].rpc,
    port: Number(env.PORT || 8787),
    dataDir: env.DATA_DIR || path.join(ROOT, 'data'),
    publicUrl,
    production,
    adminAddresses,
    trustProxy: env.TRUST_PROXY ?? null,
    limits: limitsFromEnv(env),
    cacheMs: Number(env.CHAIN_CACHE_MS || 10_000),
    whitelistCooldownMs: Number(env.WHITELIST_COOLDOWN_MS ?? 5000),
    ipfsGateway: env.IPFS_GATEWAY || 'https://ipfs.io/ipfs/',
    // origins the browser may call besides this site (the chain RPC; WalletConnect relays when added)
    connectSrc: [new URL(env.PUBLIC_RPC_URL || NETWORKS[chainId].rpc).origin, ...String(env.CONNECT_SRC || '').split(',').map((s) => s.trim()).filter(Boolean)],
    confirmations: Number(env.CONFIRMATIONS ?? (chainId === 31337 ? 0 : 3)),
    pollMs: Number(env.INDEX_POLL_MS || 5000),
    deployments: loadDeployments(chainId, env),
    distDir: path.join(ROOT, 'web', 'dist'),
  };
}
