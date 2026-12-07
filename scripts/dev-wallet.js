// Browser test helper (local chain only): a stand-in wallet that forwards every request to the Hardhat node,
// whose dev accounts are unlocked, so signing and sending are real on the local chain.
// Used by Playwright: page.addInitScript({ path: 'scripts/dev-wallet.js' }) after setting window.__DEV_ACCOUNT.
(() => {
  const RPC = 'http://127.0.0.1:8545';
  const account = () => window.__DEV_ACCOUNT || '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  let id = 0;
  const rpc = async (method, params = []) => {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  };
  const listeners = {};
  window.ethereum = {
    isMetaMask: true,
    async request({ method, params }) {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account()];
      if (method === 'eth_chainId') return '0x7a69';
      if (method === 'net_version') return '31337';
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [{ parentCapability: 'eth_accounts' }];
      return rpc(method, params);
    },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); },
    removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
  };
})();
