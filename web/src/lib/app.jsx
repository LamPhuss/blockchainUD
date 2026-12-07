// App-wide state: server config, toasts, sign-in (SIWE) and a transaction helper.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAccount, useChainId, usePublicClient, useSignMessage, useWriteContract } from 'wagmi';
import { createSiweMessage } from 'viem/siwe';
import { api, setCsrf } from './api.js';
import { txErrorMessage } from './errors.js';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

export function AppProvider({ config, children }) {
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);
  const toast = useCallback((text, { kind = 'ok', link = null, ms = 6000 } = {}) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-3), { id, text, kind, link }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);

  // ---- session (server side) ----
  const { address } = useAccount();
  const [session, setSession] = useState({ loading: true, address: null });
  const refreshSession = useCallback(async () => {
    try {
      const me = await api('/auth/me');
      setCsrf(me?.csrf);
      setSession({ loading: false, address: me?.address ?? null });
    } catch {
      setSession({ loading: false, address: null });
    }
  }, []);
  useEffect(() => { refreshSession(); }, [refreshSession]);

  const { signMessageAsync } = useSignMessage();
  const chainId = useChainId();
  const signIn = useCallback(async () => {
    if (!address) throw new Error('Connect a wallet first.');
    const { nonce, domain, uri } = await api('/auth/nonce');
    const message = createSiweMessage({
      address, chainId, domain, nonce, uri, version: '1',
      statement: 'Sign in to Sealpad. This only proves you own this wallet: no transaction, no gas.',
    });
    const signature = await signMessageAsync({ message });
    const res = await api('/auth/verify', { method: 'POST', body: { message, signature } });
    setCsrf(res.csrf);
    setSession({ loading: false, address: res.address });
    return res.address;
  }, [address, chainId, signMessageAsync]);

  const signOut = useCallback(async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* already out */ }
    setCsrf(null);
    setSession({ loading: false, address: null });
  }, []);

  // Signed in only counts for the wallet that is connected right now.
  const signedIn = !!address && session.address === address.toLowerCase();

  const value = useMemo(() => ({
    config, network: config.network, contracts: config.contracts, isAdmin: signedIn && config.admin,
    toast, signedIn, session, signIn, signOut, refreshSession,
  }), [config, toast, signedIn, session, signIn, signOut, refreshSession]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'err' ? 'toast--err' : ''}`}>
            {t.text} {t.link && <a href={t.link} target="_blank" rel="noopener noreferrer">View</a>}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

/**
 * Send a contract call and wait for it: run({ address, abi, functionName, args, value }, { done: 'Committed' }).
 * Resolves with the receipt, or null when it failed (the reason is shown as a toast).
 */
export function useTx() {
  const { toast, network } = useApp();
  const client = usePublicClient();
  const { writeContractAsync } = useWriteContract();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (req, { done = 'Done', pending = 'Confirm in your wallet…' } = {}) => {
    setBusy(true);
    try {
      toast(pending, { ms: 4000 });
      const hash = await writeContractAsync(req);
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('The transaction reverted.');
      toast(done, { link: network.explorer ? `${network.explorer}/tx/${hash}` : null });
      return receipt;
    } catch (e) {
      toast(txErrorMessage(e), { kind: 'err', ms: 9000 });
      return null;
    } finally {
      setBusy(false);
    }
  }, [client, writeContractAsync, toast, network]);
  return { run, busy };
}
