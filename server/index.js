// Start the Sealpad server: config → store → chain → indexer → HTTP.
import path from 'node:path';
import { loadConfig } from './config.js';
import { openStore } from './store.js';
import { createChain } from './chain.js';
import { createIndexer } from './indexer.js';
import { createApp } from './app.js';

const config = loadConfig();
const store = openStore(path.join(config.dataDir, `sealpad-${config.chainId}.db`));
const chain = createChain({ chainId: config.chainId, rpcUrl: config.rpcUrl, deployments: config.deployments });
const indexer = createIndexer({ chain, store, fromBlock: config.deployments.fromBlock, confirmations: config.confirmations });
indexer.start(config.pollMs);

const purge = setInterval(() => store.sessions.purge(), 3600_000);
purge.unref();

const server = createApp({ store, chain, config }).listen(config.port, () => {
  console.log(`Sealpad API on :${config.port}, chain ${config.chainId} (${config.rpcUrl}), site ${config.publicUrl}`);
  if (!config.adminAddresses.length) console.log('admin: none (set ADMIN_ADDRESSES to wallet addresses to enable moderation)');
});

const shutdown = () => {
  indexer.stop();
  server.close(() => { store.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e));
process.on('uncaughtException', (e) => console.error('uncaught exception:', e));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
