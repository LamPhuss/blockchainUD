// Copy the ABIs the app needs from the Hardhat build into shared/abi/ (committed, so the app runs without
// compiling the contracts). Run after changing a contract:  cd contracts && npx hardhat compile && cd .. && npm run abi
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = ['SealLaunchFactory', 'SealRaise', 'SealToken', 'SealCollectionFactory', 'SealCollection', 'SealMarket'];
const out = path.join(root, 'shared', 'abi');
mkdirSync(out, { recursive: true });
for (const name of NAMES) {
  const art = JSON.parse(readFileSync(path.join(root, 'contracts', 'artifacts', 'contracts', `${name}.sol`, `${name}.json`), 'utf8'));
  writeFileSync(path.join(out, `${name}.json`), JSON.stringify(art.abi, null, 1) + '\n');
  console.log(`${name}: ${art.abi.length} entries`);
}
