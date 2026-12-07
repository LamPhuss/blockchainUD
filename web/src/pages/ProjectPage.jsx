import { useEffect } from 'react';
import { useAccount } from 'wagmi';
import { useApp } from '../lib/app.jsx';
import { useProject } from '../lib/queries.js';
import { Link } from '../router.jsx';
import { Seal } from '../components/Seal.jsx';
import { SafeImage } from '../components/SafeImage.jsx';
import { RaisePanel } from './RaisePanel.jsx';
import { CollectionPanel } from './CollectionPanel.jsx';
import { shortAddr, explorerLink } from '../lib/format.js';

export function ProjectHead({ p, children }) {
  const { network } = useApp();
  const link = explorerLink(network, 'address', p.address);
  return (
    <header className="phead">
      {p.meta?.image ? <SafeImage className="phead__img" src={p.meta.image} /> : <Seal chars={p.symbol.slice(0, 2)} size={88} seed={parseInt(p.address.slice(2, 8), 16)} />}
      <div style={{ minWidth: 0, flex: 1 }}>
        <p className="kicker"><i />{p.kind === 'raise' ? 'Token raise' : 'NFT collection'}</p>
        <h1>{p.name}</h1>
        <div className="phead__meta">
          <span>${p.symbol}</span>
          {link ? <a href={link} target="_blank" rel="noopener noreferrer">{shortAddr(p.address)}</a> : <span>{shortAddr(p.address)}</span>}
          {p.verified && <span className="badge badge--verified">Verified</span>}
          {p.hidden && <span className="badge badge--bad">Hidden by Sealpad</span>}
        </div>
      </div>
      {children}
    </header>
  );
}

function About({ p }) {
  const m = p.meta || {};
  const links = [['Website', m.website], ['X', m.x && `https://x.com/${m.x}`], ['Telegram', m.telegram], ['Discord', m.discord]].filter(([, url]) => url);
  return (
    <div className="panel">
      <h3>About</h3>
      {m.description ? <p className="desc">{m.description}</p> : <p className="muted" style={{ margin: 0 }}>The creator has not written anything yet.</p>}
      {links.length > 0 && <div className="links">{links.map(([label, url]) => <a key={label} className="linkish" href={url} target="_blank" rel="noopener noreferrer nofollow">{label}</a>)}</div>}
      <div className="note" style={{ marginTop: 18 }}>Anyone can launch on Sealpad. {p.verified ? 'Sealpad checked who runs this project.' : 'Sealpad has not verified this project: do your own research.'}</div>
    </div>
  );
}

export function ProjectPage({ address }) {
  const { address: account } = useAccount();
  const { data: p, isLoading, error } = useProject(address);
  useEffect(() => { if (p) document.title = `${p.name} · Sealpad`; }, [p]);
  if (isLoading) return <div className="wrap empty">Reading the project from the chain…</div>;
  if (error) return <div className="wrap empty">{error.code === 'not_found' ? 'No Sealpad project at this address (new projects take a few seconds to appear).' : error.message}</div>;
  const manager = p.kind === 'raise' ? p.state?.creator : p.state?.owner;
  const isManager = account && manager && manager.toLowerCase() === account.toLowerCase();
  return (
    <div className="wrap">
      <nav className="crumbs"><Link to="/explore">Explore</Link><span>/</span><span>{p.symbol}</span></nav>
      <ProjectHead p={p}>{isManager && <Link className="btn btn--line btn--sm" to={`/p/${p.address}/manage`}>Manage</Link>}</ProjectHead>
      <div className="cols">
        <div>{p.kind === 'raise' ? <RaisePanel project={p} /> : <CollectionPanel project={p} />}</div>
        <div><About p={p} /></div>
      </div>
    </div>
  );
}
