import { useEffect, useState } from 'react';
import { ProjectCard } from '../components/ProjectCard.jsx';
import { useProjects } from '../lib/queries.js';

export function ProjectList({ kind, q, mine = false }) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [kind, q]);
  const { data, isLoading, error } = useProjects({ kind, q, page, mine });
  const items = data?.data ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.meta.total / data.meta.pageSize)) : 1;
  return (
    <>
      {error && <div className="empty">{error.message}</div>}
      {isLoading && <div className="empty">Loading…</div>}
      {!isLoading && !error && !items.length && <div className="empty">No projects found.</div>}
      <div className="grid">{items.map((p) => <ProjectCard key={p.address} p={p} />)}</div>
      {pages > 1 && (
        <div className="actions" style={{ marginTop: 22 }}>
          <button className="btn btn--line btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="mono muted">{page} / {pages}</span>
          <button className="btn btn--line btn--sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </>
  );
}

export function Explore() {
  const initial = new URLSearchParams(location.search).get('kind');
  const [kind, setKind] = useState(['raise', 'collection'].includes(initial) ? initial : null);
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 300); return () => clearTimeout(t); }, [typed]);
  return (
    <div className="wrap">
      <p className="kicker"><i />Explore</p>
      <h1 style={{ font: '900 clamp(36px,5vw,64px)/1 var(--display)', letterSpacing: '-0.045em', margin: '10px 0 26px' }}>Every launch on Sealpad</h1>
      <div className="toolbar">
        <div className="seg" role="tablist">
          {[[null, 'All'], ['raise', 'Token raises'], ['collection', 'NFT collections']].map(([k, label]) => (
            <button key={label} role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{label}</button>
          ))}
        </div>
        <input className="input search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search name, symbol or address" aria-label="Search" />
      </div>
      <ProjectList kind={kind} q={q} />
    </div>
  );
}
