require('@nomicfoundation/hardhat-toolbox');

// Deployer key comes from the environment only. Never commit it.
const accounts = process.env.DEPLOYER_KEY ? [process.env.DEPLOYER_KEY] : [];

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
      accounts,
    },
    bsc: {
      url: process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com',
      chainId: 56,
      accounts,
    },
  },
};
