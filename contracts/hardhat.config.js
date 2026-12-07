require('@nomicfoundation/hardhat-toolbox');

const fs = require('node:fs');
const path = require('node:path');

// Deployer key: the environment, or a local env file (gitignored). Never commit a key.
//   .env.testnet  → used for --network bscTestnet
//   .env.mainnet  → used for --network bsc
function keyFrom(file) {
  const f = path.join(__dirname, file);
  if (!fs.existsSync(f)) return [];
  const m = /^DEPLOYER_KEY=(0x[0-9a-fA-F]{64})\s*$/m.exec(fs.readFileSync(f, 'utf8'));
  return m ? [m[1]] : [];
}
const envKey = process.env.DEPLOYER_KEY ? [process.env.DEPLOYER_KEY] : null;

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: '0.8.26',
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      // OpenZeppelin 5.x uses MCOPY. BNB Chain mainnet and testnet run Cancun opcodes since the Tycho fork (2024).
      evmVersion: 'cancun',
    },
  },
  networks: {
    hardhat: { chainId: 31337 },
    bscTestnet: {
      url: process.env.BSC_TESTNET_RPC || 'https://bsc-testnet-rpc.publicnode.com',
      chainId: 97,
      accounts: envKey || keyFrom('.env.testnet'),
    },
    bsc: {
      url: process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com',
      chainId: 56,
      accounts: envKey || keyFrom('.env.mainnet'),
    },
  },
};
