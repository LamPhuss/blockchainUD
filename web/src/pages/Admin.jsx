import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useApp } from '../lib/app.jsx';
import { NeedSignIn } from '../components/Gate.jsx';
import { Link } from '../router.jsx';
import { shortAddr } from '../lib/format.js';

function Projects() {
  const { toast } = useApp();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['admin-projects', q], queryFn: () => api(`/admin/projects?q=${encodeURIComponent(q)}`) });
  const flag = async (p, change) => {
    try { await api(`/admin/projects/${p.address}`, { method: 'POST', body: change }); list.refetch(); qc.invalidateQueries({ queryKey: ['admin-log'] }); qc.invalidateQueries({ queryKey: ['projects'] }); } catch (e) { toast(e.message, { kind: 'err' }); }
  };
  return (
    <div className="panel">
      <h3>Projects</h3>
      <input className="input search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" style={{ marginBottom: 14 }} />
      <table className="table">
        <thead><tr><th>Project</th><th>Kind</th><th>Creator</th><th className="r">Moderation</th></tr></thead>
        <tbody>
          {(list.data?.data || []).map((p) => (
            <tr key={p.address}>
              <td><Link to={`/p/${p.address}`}>{p.name}</Link> <span className="muted mono">${p.symbol}</span></td>
              <td>{p.kind}</td>
              <td className="mono">{shortAddr(p.creator)}</td>
              <td className="r">
                <div className="actions" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn btn--line btn--sm" onClick={() => flag(p, { verified: !p.verified })}>{p.verified ? 'Unverify' : 'Verify'}</button>
                  <button className={`btn btn--sm ${p.hidden ? 'btn--line' : 'btn--danger'}`} onClick={() => flag(p, { hidden: !p.hidden })}>{p.hidden ? 'Unhide' : 'Hide'}</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Log() {
  const log = useQuery({ queryKey: ['admin-log'], queryFn: () => api('/admin/log?limit=100') });
  return (
    <div className="panel">
      <h3>Audit log</h3>
      <table className="table">
        <tbody>
          {(log.data || []).map((x) => (
            <tr key={x.id}>
              <td className="mono muted">{x.at.replace('T', ' ').slice(0, 19)}</td>
              <td className="mono">{shortAddr(x.actor)}</td>
              <td className="mono">{x.action}</td>
              <td className="mono muted">{x.target ? shortAddr(x.target) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Admin() {
  const { isAdmin, signedIn } = useApp();
  return (
    <div className="wrap">
      <p className="kicker"><i />Admin</p>
      <h1 style={{ font: '900 clamp(34px,5vw,60px)/1 var(--display)', letterSpacing: '-0.045em', margin: '10px 0 26px' }}>Moderation</h1>
      <NeedSignIn text="Sign in with an admin wallet.">
        {signedIn && !isAdmin ? <div className="empty">This wallet is not a Sealpad admin.</div> : (
          <div className="cols"><div><Projects /></div><div><Log /></div></div>
        )}
      </NeedSignIn>
    </div>
  );
}
