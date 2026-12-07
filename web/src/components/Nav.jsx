import { useState } from 'react';
import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { useApp } from '../lib/app.jsx';
import { Link } from '../router.jsx';
import { Seal } from './Seal.jsx';
import { shortAddr } from '../lib/format.js';

function WalletModal({ onClose }) {
  const { connectors, connectAsync, isPending } = useConnect();
  const { toast } = useApp();
  // injected() is the generic fallback; EIP-6963 wallets show up by name with their icon
  const list = connectors.filter((c) => !(c.id === 'injected' && connectors.some((x) => x.type === 'injected' && x.id !== 'injected')));
  const pick = async (c) => {
    try {
      await connectAsync({ connector: c });
      onClose();
    } catch (e) {
      toast(e?.shortMessage || 'Could not connect this wallet.', { kind: 'err' });
    }
  };
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Connect a wallet">
      <div className="modal__scrim" onClick={onClose} />
      <div className="modal__panel">
        <h2>Connect a wallet</h2>
        <p className="muted">Any BNB Chain wallet: MetaMask, Trust, Binance Web3, OKX… Connecting does not send anything.</p>
        <div className="wallets">
          {list.map((c) => (
            <button key={c.uid} onClick={() => pick(c)} disabled={isPending}>
              {c.icon ? <img src={c.icon} alt="" /> : <Seal chars="印" size={26} seed={3} />}
              {c.id === 'injected' ? 'Browser wallet' : c.name}
            </button>
          ))}
          {!list.length && <p className="muted">No wallet found in this browser. Install MetaMask or Trust Wallet.</p>}
        </div>
      </div>
    </div>
  );
}

export function ConnectButton() {
  const { address, isConnected, chainId } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending } = useSwitchChain();
  const { network, signedIn, signOut } = useApp();
  const [open, setOpen] = useState(false);

  if (!isConnected) {
    return (
      <>
        <button className="btn btn--ink btn--sm" onClick={() => setOpen(true)}><span className="btn__mark" />Connect wallet</button>
        {open && <WalletModal onClose={() => setOpen(false)} />}
      </>
    );
  }
  if (chainId !== network.id) {
    return <button className="btn btn--danger btn--sm" onClick={() => switchChain({ chainId: network.id })} disabled={isPending}>Switch to {network.name}</button>;
  }
  return (
    <button
      className="btn btn--line btn--sm mono"
      title="Disconnect"
      onClick={() => { if (signedIn) signOut(); disconnect(); }}
    >
      {signedIn && <Seal chars="印" size={16} seed={5} />}{shortAddr(address)}
    </button>
  );
}

export function Nav({ route }) {
  const { network, isAdmin } = useApp();
  const on = (n) => (route.name === n ? 'on' : '');
  return (
    <header className="nav">
      <div className="wrap nav__in">
        <Link className="brand" to="/"><Seal chars="印台" size={30} seed={7} />Sealpad</Link>
        <nav className="nav__links" aria-label="Main">
          <Link to="/explore" className={on('explore')}>Explore</Link>
          <Link to="/create/raise" className={on('createRaise')}>Launch a token</Link>
          <Link to="/create/collection" className={on('createCollection')}>Launch NFTs</Link>
          <Link to="/me" className={on('me')}>My projects</Link>
          {isAdmin && <Link to="/admin" className={on('admin')}>Admin</Link>}
        </nav>
        <div className="nav__right">
          <span className={`netpill ${network.testnet ? 'is-test' : ''}`}>{network.name}</span>
          <ConnectButton />
        </div>
      </div>
    </header>
  );
}
