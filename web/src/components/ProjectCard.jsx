import { Link } from '../router.jsx';
import { Seal } from './Seal.jsx';
import { SafeImage } from './SafeImage.jsx';

export function ProjectCard({ p }) {
  const desc = p.meta?.description || (p.kind === 'raise' ? 'Token raise on Sealpad.' : 'NFT collection on Sealpad.');
  return (
    <Link className="card" to={`/p/${p.address}`}>
      <div className="card__top">
        {p.meta?.image ? <SafeImage className="card__img" src={p.meta.image} alt="" /> : <Seal chars={p.symbol.slice(0, 2)} size={52} seed={parseInt(p.address.slice(2, 8), 16)} />}
        <div style={{ minWidth: 0 }}>
          <p className="card__name">{p.name}</p>
          <span className="card__sym">${p.symbol}</span>
        </div>
      </div>
      <p className="card__desc">{desc}</p>
      <div className="card__foot">
        <span className="badge">{p.kind === 'raise' ? 'Token raise' : 'NFT'}</span>
        {p.verified && <span className="badge badge--verified">Verified</span>}
        {p.hidden && <span className="badge badge--bad">Hidden</span>}
      </div>
    </Link>
  );
}
