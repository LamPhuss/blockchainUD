// What a page needs before it can act: a wallet on the right chain, then (for the server) a signature.
import { useAccount } from 'wagmi';
import { useState } from 'react';
import { useApp } from '../lib/app.jsx';
import { ConnectButton } from './Nav.jsx';
import { txErrorMessage } from '../lib/errors.js';

export function NeedWallet({ children, text = 'Connect a wallet to continue.' }) {
  const { isConnected, chainId } = useAccount();
  const { network } = useApp();
  if (isConnected && chainId === network.id) return children;
  return (
    <div className="empty">
      <p>{text}</p>
      <ConnectButton />
    </div>
  );
}

/** Wallet connected and signed in to the server (needed to edit project info and whitelists). */
export function NeedSignIn({ children, text = 'Sign in with your wallet to manage this.' }) {
  const { signedIn, signIn, toast } = useApp();
  const [busy, setBusy] = useState(false);
  if (signedIn) return children;
  const go = async () => {
    setBusy(true);
    try { await signIn(); } catch (e) { toast(e?.message?.includes('rejected') ? 'You cancelled the signature.' : txErrorMessage(e), { kind: 'err' }); }
    setBusy(false);
  };
  return (
    <NeedWallet text={text}>
      <div className="empty">
        <p>{text}</p>
        <p className="muted">Your wallet signs a short message. No transaction, no gas.</p>
        <button className="btn btn--ink" onClick={go} disabled={busy}><span className="btn__mark" />{busy ? 'Waiting for signature…' : 'Sign in'}</button>
      </div>
    </NeedWallet>
  );
}
