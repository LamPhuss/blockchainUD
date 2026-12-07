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

    /**
     * Market events and NFT transfers of the given collections between two blocks, oldest first:
     * { type: 'listed' | 'cancelled' | 'sold' | 'transfer', collection, tokenId, ... }.
     */
    async nftLogs(collections, fromBlock, toBlock) {
      const range = { fromBlock: BigInt(fromBlock), toBlock: BigInt(toBlock) };
      const market = client.getContractEvents({ address: deployments.market, abi: ABI.market, ...range });
      const transfers = [];
      for (let i = 0; i < collections.length; i += 100) {
        transfers.push(client.getContractEvents({ address: collections.slice(i, i + 100), abi: ABI.collection, eventName: 'Transfer', ...range }));
      }
      const [m, ...ts] = await Promise.all([market, ...transfers]);
      const out = [];
      for (const l of m) {
        const base = { collection: String(l.args.collection).toLowerCase(), tokenId: String(l.args.tokenId), block: Number(l.blockNumber), logIndex: l.logIndex };
        if (l.eventName === 'Listed') out.push({ ...base, type: 'listed', seller: String(l.args.seller).toLowerCase(), price: String(l.args.price) });
        else if (l.eventName === 'Cancelled') out.push({ ...base, type: 'cancelled' });
        else if (l.eventName === 'Sold') out.push({ ...base, type: 'sold', price: String(l.args.price) });
      }
      for (const l of ts.flat()) {
        out.push({ type: 'transfer', collection: l.address.toLowerCase(), tokenId: String(l.args.tokenId), to: String(l.args.to).toLowerCase(), block: Number(l.blockNumber), logIndex: l.logIndex });
      }
      return out.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    },

    tokenURI: (collection, tokenId) => client.readContract({ address: collection, abi: ABI.collection, functionName: 'tokenURI', args: [BigInt(tokenId)] }),

    /** isLive for several tokens of one collection on the market. */
    async liveListings(collection, tokenIds) {
      return Promise.all(tokenIds.map((id) => client.readContract({ address: deployments.market, abi: ABI.market, functionName: 'isLive', args: [collection, BigInt(id)] })));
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
