// Lists new raises and collections from the factory events, and keeps NFT owners and market listings. Remembers the last block it read (kv), reads in
// chunks so public RPC limits hold, and never stops on an RPC error (it retries at the next poll).
export function createIndexer({ chain, store, fromBlock = 0, chunk = 2000, confirmations = 0, log = console.log }) {
  const key = `indexer:${chain.chainId}:block`;
  let running = false;

  async function poll() {
    if (running) return 0;
    running = true;
    let added = 0;
    try {
      const head = (await chain.latestBlock()) - confirmations;
      const saved = store.kv.get(key);
      let from = saved == null ? Number(fromBlock) : Number(saved) + 1;
      while (from <= head) {
        const to = Math.min(head, from + chunk - 1);
        const logs = await chain.factoryLogs(from, to);
        for (const p of logs) {
          store.projects.upsert({ ...p, chainId: chain.chainId });
          added++;
        }
        // collections known now (including ones created in this chunk) → their transfers and market events
        const collections = store.projects.addresses('collection');
        if (collections.length && chain.nftLogs) store.nfts.apply(await chain.nftLogs(collections, from, to));
        store.kv.set(key, to);
        from = to + 1;
      }
      if (added) log(`indexer: ${added} new project(s), up to block ${head}`);
    } finally {
      running = false;
    }
    return added;
  }

  let timer = null;
  return {
    poll,
    start(pollMs = 5000) {
      const loop = async () => {
        try { await poll(); } catch (e) { log(`indexer error: ${e.shortMessage || e.message}`); }
        timer = setTimeout(loop, pollMs);
      };
      return loop();
    },
    stop() { clearTimeout(timer); },
  };
}
