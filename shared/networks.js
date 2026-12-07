// Networks Sealpad runs on. Shared by the server and the web app.
export const NETWORKS = {
  31337: {
    id: 31337,
    name: 'Local (Hardhat)',
    rpc: 'http://127.0.0.1:8545',
    explorer: null,
    currency: 'ETH',
    testnet: true,
  },
  97: {
    id: 97,
    name: 'BNB Smart Chain Testnet',
    rpc: 'https://bsc-testnet-rpc.publicnode.com',
    explorer: 'https://testnet.bscscan.com',
    currency: 'tBNB',
    testnet: true,
  },
  56: {
    id: 56,
    name: 'BNB Smart Chain',
    rpc: 'https://bsc-rpc.publicnode.com',
    explorer: 'https://bscscan.com',
    currency: 'BNB',
    testnet: false,
  },
};

export const KINDS = ['raise', 'collection'];
