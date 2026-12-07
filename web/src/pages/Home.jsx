import { Link } from '../router.jsx';
import { Seal } from '../components/Seal.jsx';
import { ProjectCard } from '../components/ProjectCard.jsx';
import { useProjects } from '../lib/queries.js';

function Shelf({ kind, title }) {
  const { data, isLoading, error } = useProjects({ kind });
  const items = data?.data ?? [];
  return (
    <section className="sec">
      <div className="sec__head">
        <div>
          <p className="kicker"><i />{kind === 'raise' ? 'Token raises' : 'NFT collections'}</p>
          <h2>{title}</h2>
        </div>
        <Link className="linkish" to={`/explore?kind=${kind}`}>See all</Link>
      </div>
      {error && <div className="empty">{error.message}</div>}
      {isLoading && <div className="empty">Loading…</div>}
      {!isLoading && !error && !items.length && <div className="empty">Nothing launched yet. Be the first.</div>}
      <div className="grid">{items.slice(0, 6).map((p) => <ProjectCard key={p.address} p={p} />)}</div>
    </section>
  );
}

export function Home() {
  return (
    <div className="wrap">
      <section className="hero">
        <div>
          <p className="kicker"><i />Launchpad on BNB Chain</p>
          <h1>Launch it. <em>Seal</em> who buys.</h1>
          <p className="lede">
            Create a token raise or an NFT collection in one transaction, then stamp the wallets that may buy.
            Raises launch straight into PancakeSwap with the liquidity burned, or refund everyone in full.
          </p>
          <div className="hero__cta">
            <Link className="btn btn--ink" to="/create/raise"><span className="btn__mark" />Launch a token</Link>
            <Link className="btn btn--line" to="/create/collection">Launch NFTs</Link>
          </div>
        </div>
        <Seal chars="印台" size={300} seed={7} className="hero__seal" />
      </section>
      <Shelf kind="raise" title="Latest raises" />
      <Shelf kind="collection" title="Latest collections" />
    </div>
  );
}
