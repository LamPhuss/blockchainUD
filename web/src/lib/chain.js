// wagmi setup for the one chain this Sealpad server runs on, plus the contract ABIs.
import { createConfig, http } from 'wagmi';
import { injected, walletConnect } from 'wagmi/connectors';
import launchFactory from '../../../shared/abi/SealLaunchFactory.json';
import raise from '../../../shared/abi/SealRaise.json';
import token from '../../../shared/abi/SealToken.json';
import collectionFactory from '../../../shared/abi/SealCollectionFactory.json';
import collection from '../../../shared/abi/SealCollection.json';
import market from '../../../shared/abi/SealMarket.json';

export const ABI = { launchFactory, raise, token, collectionFactory, collection, market };

/** viem chain object from the server's network description. */
export function chainFrom(network) {
  return {
    id: network.id,
    name: network.name,
    nativeCurrency: { name: network.currency, symbol: network.currency, decimals: 18 },
    rpcUrls: { default: { http: [network.rpc] } },
    blockExplorers: network.explorer ? { default: { name: 'BscScan', url: network.explorer } } : undefined,
    testnet: network.testnet,
  };
}

export function makeWagmiConfig(network) {
  const chain = chainFrom(network);
  const wcId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;
  return createConfig({
    chains: [chain],
    // injected() finds every browser wallet (MetaMask, Trust, Binance Web3, OKX...) through EIP-6963.
    connectors: [injected({ shimDisconnect: true }), ...(wcId ? [walletConnect({ projectId: wcId, showQrModal: true })] : [])],
    transports: { [chain.id]: http(network.rpc) },
  });
}
