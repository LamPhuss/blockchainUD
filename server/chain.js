// Reads from the chain with viem: factory events for the indexer, and the live state of a raise or a collection.
// Everything returned is JSON-safe (bigints become decimal strings).
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { NETWORKS } from '../shared/networks.js';

const abi = (name) => JSON.parse(readFileSync(new URL(`../shared/abi/${name}.json`, import.meta.url), 'utf8'));
export const ABI = {
  launchFactory: abi('SealLaunchFactory'),
  raise: abi('SealRaise'),
  collectionFactory: abi('SealCollectionFactory'),
  collection: abi('SealCollection'),
  market: abi('SealMarket'),
};

const RAISE_FIELDS = [
  'creator', 'token', 'opensAt', 'closesAt', 'launchDeadline', 'softCap', 'hardCap', 'publicCap', 'saleTokens',
  'liquidityTokens', 'liquidityBps', 'feeBps', 'merkleRoot', 'totalCommitted', 'contributors', 'finalized',
  'successful', 'launched', 'aborted', 'pair',
];
const COLLECTION_FIELDS = [
  'owner', 'maxSupply', 'totalSupply', 'whitelistPrice', 'publicPrice', 'whitelistStart', 'publicStart',
  'maxPerWallet', 'merkleRoot', 'metadataFrozen', 'feeBps',
];

/** bigint → string, deep. */
export const jsonSafe = (v) =>
  typeof v === 'bigint' ? v.toString()
    : Array.isArray(v) ? v.map(jsonSafe)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonSafe(x)]))
        : v;

export function createChain({ chainId, rpcUrl, deployments }) {
  const net = NETWORKS[chainId];
  if (!net) throw new Error(`unsupported chain ${chainId}`);
  const client = createPublicClient({
    chain: {
      id: chainId, name: net.name,
      nativeCurrency: { name: net.currency, symbol: net.currency, decimals: 18 },
      rpcUrls: { default: { http: [rpcUrl || net.rpc] } },
    },
    transport: http(rpcUrl || net.rpc, { retryCount: 2, timeout: 15_000 }),
  });

  const readFields = async (address, contractAbi, fields) => {
    const values = await Promise.all(fields.map((functionName) => client.readContract({ address, abi: contractAbi, functionName })));
    return jsonSafe(Object.fromEntries(fields.map((f, i) => [f, values[i]])));
  };

  return {
    client,
    chainId,
    latestBlock: async () => Number(await client.getBlockNumber()),

    /** RaiseCreated + CollectionCreated between two blocks (inclusive), oldest first. */
    async factoryLogs(fromBlock, toBlock) {
      const range = { fromBlock: BigInt(fromBlock), toBlock: BigInt(toBlock) };
      const [raises, cols] = await Promise.all([
        client.getContractEvents({ address: deployments.launchFactory, abi: ABI.launchFactory, eventName: 'RaiseCreated', ...range }),
        client.getContractEvents({ address: deployments.collectionFactory, abi: ABI.collectionFactory, eventName: 'CollectionCreated', ...range }),
      ]);
      const out = [
        ...raises.map((l) => ({ kind: 'raise', address: l.args.raise, token: l.args.token, creator: l.args.creator, name: l.args.name, symbol: l.args.symbol, block: Number(l.blockNumber), tx: l.transactionHash, logIndex: l.logIndex })),
        ...cols.map((l) => ({ kind: 'collection', address: l.args.collection, token: null, creator: l.args.creator, name: l.args.name, symbol: l.args.symbol, block: Number(l.blockNumber), tx: l.transactionHash, logIndex: l.logIndex })),
      ];
      return out.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    },

    readRaise: (address) => readFields(address, ABI.raise, RAISE_FIELDS),

    async readCollection(address) {
      const base = await readFields(address, ABI.collection, COLLECTION_FIELDS);
      const [receiver, amount] = await client.readContract({ address, abi: ABI.collection, functionName: 'royaltyInfo', args: [1n, 10_000n] });
      return { ...base, royaltyReceiver: receiver, royaltyBps: Number(amount) };
    },

    /** Who manages a project now: the raise creator (fixed) or the collection owner (transferable). */
    async managerOf(project) {
      const functionName = project.kind === 'raise' ? 'creator' : 'owner';
      const abiFor = project.kind === 'raise' ? ABI.raise : ABI.collection;
      return String(await client.readContract({ address: project.address, abi: abiFor, functionName })).toLowerCase();
    },
  };
}
