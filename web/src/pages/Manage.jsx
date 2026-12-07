import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useApp, useTx } from '../lib/app.jsx';
import { ABI } from '../lib/chain.js';
import { useProject } from '../lib/queries.js';
import { useReads, useRefresh } from '../lib/reads.js';
import { Link } from '../router.jsx';
import { NeedSignIn } from '../components/Gate.jsx';
import { Field } from '../components/Field.jsx';
import { ProjectHead } from './ProjectPage.jsx';
import { fmtBnb } from '../lib/format.js';

const META_FIELDS = [
  ['image', 'Logo image', 'https://… or ipfs://…'], ['website', 'Website', 'https://…'], ['x', 'X handle', '@yourproject'],
  ['telegram', 'Telegram', 'https://t.me/…'], ['discord', 'Discord', 'https://discord.gg/…'],
];

function MetaForm({ p }) {
  const { toast } = useApp();
  const refresh = useRefresh();
  const [m, setM] = useState({ description: '', ...p.meta });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/projects/${p.address}/meta`, { method: 'PUT', body: m });
      setErrors({});
      toast('Project page saved');
      refresh();
    } catch (err) {
      setErrors(err.details?.fields || {});
      toast(err.message, { kind: 'err' });
    }
    setBusy(false);
  };
  return (
    <form className="panel form" onSubmit={save}>
      <h3>Project page</h3>
      <Field label="Description" error={errors.description}>
        <textarea className="textarea" style={{ fontFamily: 'var(--sans)', fontSize: 15 }} maxLength={2000} value={m.description || ''} onChange={(e) => setM({ ...m, description: e.target.value })} placeholder="What is this project, who is behind it, what the money is for." />
      </Field>
      <div className="form__row">
        {META_FIELDS.map(([k, label, ph]) => <Field key={k} label={label} value={m[k] || ''} placeholder={ph} error={errors[k]} onChange={(e) => setM({ ...m, [k]: e.target.value })} />)}
      </div>
      <div className="actions"><button className="btn btn--ink btn--sm" disabled={busy}><span className="btn__mark" />Save</button></div>
    </form>
  );
}

function Whitelist({ p }) {
  const { toast, network } = useApp();
  const { run, busy: txBusy } = useTx();
  const refresh = useRefresh();
  const unit = p.kind === 'raise' ? `max ${network.currency} per wallet` : 'NFTs each wallet may mint';
  const draft = useQuery({ queryKey: ['wl', p.address], queryFn: () => api(`/projects/${p.address}/whitelist`) });
  const [text, setText] = useState('');
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (draft.data) setText(draft.data.entries.map((e) => `${e.address},${p.kind === 'raise' ? fmtBnb(e.amount, 18).replace(/,/g, '') : e.amount}`).join('\n'));
  }, [draft.data, p.kind]);

  const save = async () => {
    setBusy(true);
    try {
      const r = await api(`/projects/${p.address}/whitelist`, { method: 'PUT', body: { csv: text } });
      setLines([]);
      toast(`Saved ${r.count} wallets. Publish to make them count.`);
      draft.refetch();
    } catch (e) {
      setLines(e.details?.lines || []);
      toast(e.message, { kind: 'err' });
    }
    setBusy(false);
  };

  const publish = async () => {
    setBusy(true);
    try {
      // what is in the box is what gets sealed: save it first (a bad line stops here)
      await api(`/projects/${p.address}/whitelist`, { method: 'PUT', body: { csv: text } });
      setLines([]);
      const { root, count } = await api(`/projects/${p.address}/whitelist/publish`, { method: 'POST' });
      toast(`List of ${count} wallets ready. Seal it on chain in your wallet.`);
      const abi = p.kind === 'raise' ? ABI.raise : ABI.collection;
      if (await run({ address: p.address, abi, functionName: 'setRoot', args: [root] }, { done: 'Whitelist sealed on chain' })) refresh();
    } catch (e) {
      setLines(e.details?.lines || []);
      toast(e.message, { kind: 'err' });
    }
    setBusy(false);
    draft.refetch();
  };

  const upload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) return toast('That file is too large (1.5 MB at most).', { kind: 'err' });
    file.text().then(setText, () => toast('Could not read that file.', { kind: 'err' }));
  };

  const wl = p.whitelist;
  return (
    <div className="panel">
      <h3>Whitelist</h3>
      <p className="muted" style={{ marginTop: 0 }}>One wallet per line: <span className="mono">address,amount</span>, where amount is the {unit}. Up to 20,000 wallets.</p>
      <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder={`0x1234…abcd,${p.kind === 'raise' ? '0.5' : '2'}`} spellCheck="false" aria-label="Whitelist" />
      {lines.length > 0 && (
        <div className="note note--warn" style={{ marginTop: 12 }}>
          {lines.slice(0, 8).map((l) => <div key={l.line} className="mono" style={{ fontSize: 12.5 }}>line {l.line}: {l.message}</div>)}
          {lines.length > 8 && <div>…and {lines.length - 8} more</div>}
        </div>
      )}
      <div className="actions" style={{ marginTop: 14 }}>
        <button className="btn btn--line btn--sm" disabled={busy} onClick={save}>Save list</button>
        <label className="btn btn--line btn--sm">Upload CSV<input type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={upload} /></label>
        <button className="btn btn--ink btn--sm" disabled={busy || txBusy || !text.trim()} onClick={publish}><span className="btn__mark" />Publish and seal on chain</button>
      </div>
      <dl className="kv" style={{ marginTop: 18 }}>
        <dt>Saved wallets</dt><dd>{wl.draftCount}</dd>
        <dt>Published</dt><dd>{wl.published ? `${wl.published.count} wallets` : 'not yet'}</dd>
        <dt>Sealed on chain</dt><dd style={{ color: wl.inSync ? 'var(--up)' : 'var(--molten)' }}>{wl.inSync ? 'yes, buyers can use it' : wl.published ? 'no: send the setRoot transaction' : '—'}</dd>
      </dl>
    </div>
  );
}

function CollectionSettings({ p }) {
  const { run, busy } = useTx();
  const refresh = useRefresh();
  const c = { address: p.address, abi: ABI.collection };
  const { data } = useReads(['col-settings', p.address], [{ ...c, functionName: 'metadataFrozen' }]);
  const [uri, setUri] = useState('');
  const frozen = data?.[0];
  return (
    <div className="panel form">
      <h3>Metadata</h3>
      {frozen ? <p className="muted">Frozen: the metadata link can never change again.</p> : (
        <>
          <Field label="Metadata link" value={uri} onChange={(e) => setUri(e.target.value)} placeholder="ipfs://bafy…/" hint="A folder ending in / or one shared file." />
          <div className="actions">
            <button className="btn btn--line btn--sm" disabled={busy || !/^(ipfs|https):\/\/\S+$/.test(uri)} onClick={async () => { if (await run({ ...c, functionName: 'setBaseURI', args: [uri] }, { done: 'Metadata link updated' })) { await api(`/projects/${p.address}/metadata/refresh`, { method: 'POST' }).catch(() => {}); refresh(); } }}>Update link</button>
            <button className="btn btn--danger btn--sm" disabled={busy} onClick={async () => { if (window.confirm('Freeze the metadata forever? Buyers trust a frozen collection more, and you cannot undo it.') && await run({ ...c, functionName: 'freezeMetadata' }, { done: 'Metadata frozen' })) refresh(); }}>Freeze forever</button>
          </div>
        </>
      )}
    </div>
  );
}

export function Manage({ address }) {
  const { address: account } = useAccount();
  const { data: p, isLoading, error } = useProject(address);
  if (isLoading) return <div className="wrap empty">Reading the project from the chain…</div>;
  if (error) return <div className="wrap empty">{error.code === 'not_found' ? 'This project is not indexed yet. Give it a few seconds and reload.' : error.message}</div>;
  const manager = (p.kind === 'raise' ? p.state?.creator : p.state?.owner)?.toLowerCase();
  const allowed = account && manager === account.toLowerCase();
  return (
    <div className="wrap">
      <nav className="crumbs"><Link to={`/p/${p.address}`}>{p.symbol}</Link><span>/</span><span>Manage</span></nav>
      <ProjectHead p={p}><Link className="btn btn--line btn--sm" to={`/p/${p.address}`}>View page</Link></ProjectHead>
      <div style={{ marginTop: 28 }}>
        <NeedSignIn text="Sign in with the wallet that created this project.">
          {!allowed ? <div className="empty">This wallet does not manage this project.</div> : (
            <div className="cols">
              <div><Whitelist p={p} />{p.kind === 'collection' && <CollectionSettings p={p} />}</div>
              <div><MetaForm p={p} /></div>
            </div>
          )}
        </NeedSignIn>
      </div>
    </div>
  );
}
