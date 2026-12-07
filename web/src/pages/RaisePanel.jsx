import { useState } from 'react';
import { useAccount } from 'wagmi';
import { parseEther } from 'viem';
import { useApp, useTx } from '../lib/app.jsx';
import { ABI } from '../lib/chain.js';
import { useReads, useRefresh } from '../lib/reads.js';
import { useProof } from '../lib/queries.js';
import { InkBar } from '../components/InkBar.jsx';
import { NeedWallet } from '../components/Gate.jsx';
import { Field, isAmount } from '../components/Field.jsx';
import { fmtBnb, fmtUnits, fmtDate, untilText, pct, shortAddr, explorerLink } from '../lib/format.js';
import { useChainNow } from '../lib/time.js';

const FIELDS = ['opensAt', 'closesAt', 'launchDeadline', 'softCap', 'hardCap', 'publicCap', 'saleTokens', 'liquidityTokens',
  'liquidityBps', 'feeBps', 'totalCommitted', 'contributors', 'finalized', 'successful', 'launched', 'aborted', 'token', 'creator', 'pair', 'poolSeeded'];

/** One word for where the raise is, and what can be done now. */
export function raisePhase(s, now = Date.now() / 1000) {
  if (s.launched) return { key: 'launched', label: 'Launched', badge: 'ok' };
  if (s.aborted) return { key: 'refund', label: 'Aborted: refunds open', badge: 'bad' };
  if (s.finalized && !s.successful) return { key: 'refund', label: 'Soft cap missed: refunds open', badge: 'bad' };
  if (now >= Number(s.launchDeadline)) return { key: 'refund', label: 'Not launched in time: refunds open', badge: 'bad' };
  if (s.finalized && s.successful) return { key: 'launch', label: 'Funded: ready to launch', badge: 'live' };
  if (now >= Number(s.closesAt)) return { key: 'finalize', label: 'Closed: ready to settle', badge: 'live' };
  if (now >= Number(s.opensAt)) return { key: 'open', label: 'Live', badge: 'live' };
  return { key: 'soon', label: `Opens in ${untilText(Number(s.opensAt) - now + Date.now() / 1000) ?? 'a moment'}`, badge: '' };
}

function useRaise(address, account) {
  const c = { address, abi: ABI.raise };
  const base = useReads(['raise', address], FIELDS.map((functionName) => ({ ...c, functionName })));
  const mine = useReads(['raise-me', address, account], [
    { ...c, functionName: 'committed', args: [account] },
    { ...c, functionName: 'settled', args: [account] },
    { ...c, functionName: 'tokensOf', args: [account] },
    { ...c, functionName: 'refundOf', args: [account] },
  ], { enabled: !!account });
  const s = base.data ? Object.fromEntries(FIELDS.map((f, i) => [f, base.data[i]])) : null;
  const m = mine.data ? { committed: mine.data[0], settled: mine.data[1], tokens: mine.data[2], refund: mine.data[3] } : null;
  return { s, m, loading: base.isLoading, error: base.error };
}

function CommitBox({ address, s, m, proof, proofLoading }) {
  const { network } = useApp();
  const { run, busy } = useTx();
  const refresh = useRefresh();
  const [amount, setAmount] = useState('');
  const listed = proof?.listed && proof?.inSync;
  const wlCap = listed ? BigInt(proof.amount) : 0n;
  const cap = wlCap > s.publicCap ? wlCap : s.publicCap;
  const left = cap > (m?.committed ?? 0n) ? cap - (m?.committed ?? 0n) : 0n;
  if (cap === 0n && proofLoading) return <p className="muted">Checking the whitelist…</p>;
  if (cap === 0n) {
    return <div className="note note--warn">{proof?.listed && !proof?.inSync ? 'You are on the list, but the creator has not sealed it on chain yet.' : 'This wallet is not on the whitelist for this raise.'}</div>;
  }
  const valid = isAmount(amount) && parseEther(amount) <= left;
  const go = async () => {
    const r = await run({ address, abi: ABI.raise, functionName: 'commit', args: listed ? [wlCap, proof.proof] : [0n, []], value: parseEther(amount) }, { done: `Committed ${amount} ${network.currency}` });
    if (r) { setAmount(''); refresh(); }
  };
  return (
    <div className="form">
      <p className="muted" style={{ margin: 0 }}>{listed ? 'You are on the whitelist.' : 'Public commit.'} You may commit up to <b className="mono">{fmtBnb(left)}</b> more {network.currency}.</p>
      <div className="actions">
        <div style={{ flex: 1, minWidth: 160 }}><Field label={`Amount (${network.currency})`} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.5" /></div>
        <button className="btn btn--line btn--sm" type="button" onClick={() => setAmount(fmtBnb(left, 18).replace(/,/g, ''))}>Max</button>
      </div>
      <button className="btn btn--ink" disabled={!valid || busy} onClick={go}><span className="btn__mark" />{busy ? 'Committing…' : 'Commit'}</button>
    </div>
  );
}

export function RaisePanel({ project }) {
  const { address: account } = useAccount();
  const { network } = useApp();
  const { run, busy } = useTx();
  const refresh = useRefresh();
  const { s, m, error } = useRaise(project.address, account);
  const { data: proof, isLoading: proofLoading } = useProof(project.address, account);
  const now = useChainNow();
  if (!s) return <div className="panel">{error ? `Cannot read the raise from the chain (${error.shortMessage || error.message}). Retrying…` : 'Reading the raise from the chain…'}</div>;
  const phase = raisePhase(s, now);
  const call = (functionName, done) => async () => { if (await run({ address: project.address, abi: ABI.raise, functionName }, { done })) refresh(); };
  const total = Number(s.totalCommitted), hard = Number(s.hardCap);

  return (
    <>
      <div className="panel panel--sun">
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <span className={`badge ${phase.badge ? `badge--${phase.badge}` : ''}`}>{phase.label}</span>
          <span className="mono muted" style={{ fontSize: 12.5 }}>{s.contributors.toString()} contributors</span>
        </div>
        <InkBar value={total} max={hard} seed={parseInt(project.address.slice(2, 8), 16)} marks={[{ at: Number(s.softCap) / hard, label: 'soft cap' }]} />
        <div className="inkrow"><span>{fmtBnb(s.totalCommitted)} {network.currency} committed</span><span>hard cap {fmtBnb(s.hardCap)}</span></div>
        {total > hard && <p className="muted" style={{ marginBottom: 0 }}>Oversubscribed {(total / hard).toFixed(2)}×: every wallet keeps the same share, the rest is refunded at claim.</p>}
      </div>

      <div className="panel">
        <h3>Your position</h3>
        <NeedWallet text="Connect your wallet to commit or claim.">
          {m && m.committed > 0n && (
            <dl className="stats" style={{ marginBottom: 18 }}>
              <div className="stat"><dt>Committed</dt><dd>{fmtBnb(m.committed)}<small>{network.currency}</small></dd></div>
              {phase.key !== 'refund' && <div className="stat"><dt>{phase.key === 'launched' ? 'Tokens' : 'Tokens if it ended now'}</dt><dd>{fmtUnits(m.tokens, 18, 2)}<small>{project.symbol}</small></dd></div>}
              {phase.key !== 'refund' && m.refund > 0n && <div className="stat"><dt>Overflow refund</dt><dd>{fmtBnb(m.refund)}<small>{network.currency}</small></dd></div>}
            </dl>
          )}
          {phase.key === 'open' && <CommitBox address={project.address} s={s} m={m} proof={proof} proofLoading={proofLoading} />}
          {phase.key === 'soon' && <p className="muted">Commits open {fmtDate(s.opensAt)}. {proof?.listed ? 'You are on the whitelist.' : ''}</p>}
          {phase.key === 'finalize' && <button className="btn btn--ink" disabled={busy} onClick={call('finalize', 'Raise settled')}><span className="btn__mark" />Settle the raise</button>}
          {phase.key === 'launch' && (
            <div className="actions">
              <button className="btn btn--ink" disabled={busy} onClick={call('launch', 'Launched on PancakeSwap')}><span className="btn__mark" />Launch the pool</button>
              {s.poolSeeded && <button className="btn btn--danger" disabled={busy} onClick={call('abort', 'Aborted: refunds are open')}>Abort (pool was seeded)</button>}
            </div>
          )}
          {phase.key === 'launched' && m?.committed > 0n && (m.settled
            ? <p className="muted">Claimed.</p>
            : <button className="btn btn--ink" disabled={busy} onClick={call('claim', 'Tokens claimed')}><span className="btn__mark" />Claim {fmtUnits(m.tokens, 18, 2)} {project.symbol}</button>)}
          {phase.key === 'refund' && m?.committed > 0n && (m.settled
            ? <p className="muted">Refunded.</p>
            : <button className="btn btn--ink" disabled={busy} onClick={call('refund', 'Refunded')}><span className="btn__mark" />Refund {fmtBnb(m.committed)} {network.currency}</button>)}
          {['launched', 'refund'].includes(phase.key) && !(m?.committed > 0n) && <p className="muted" style={{ margin: 0 }}>This wallet did not take part in this raise.</p>}
          {['finalize', 'launch'].includes(phase.key) && <p className="muted" style={{ fontSize: 13 }}>Anyone can do this step: it only follows the rules set at creation.</p>}
        </NeedWallet>
      </div>

      <div className="panel">
        <h3>Terms</h3>
        <dl className="kv">
          <dt>Opens</dt><dd>{fmtDate(s.opensAt)}</dd>
          <dt>Closes</dt><dd>{fmtDate(s.closesAt)}</dd>
          <dt>Launch by</dt><dd>{fmtDate(s.launchDeadline)}</dd>
          <dt>Soft / hard cap</dt><dd>{fmtBnb(s.softCap)} / {fmtBnb(s.hardCap)} {network.currency}</dd>
          <dt>Public cap per wallet</dt><dd>{s.publicCap === 0n ? 'whitelist only' : `${fmtBnb(s.publicCap)} ${network.currency}`}</dd>
          <dt>Tokens for contributors</dt><dd>{fmtUnits(s.saleTokens)}</dd>
          <dt>Tokens in the pool</dt><dd>{fmtUnits(s.liquidityTokens)} (LP burned)</dd>
          <dt>BNB into the pool</dt><dd>{pct(s.liquidityBps)}</dd>
          <dt>Platform fee</dt><dd>{pct(s.feeBps)}</dd>
          <dt>Token</dt><dd>{explorerLink(network, 'token', s.token) ? <a href={explorerLink(network, 'token', s.token)} target="_blank" rel="noopener noreferrer">{shortAddr(s.token)}</a> : shortAddr(s.token)}</dd>
          {s.launched && <><dt>Pool</dt><dd>{shortAddr(s.pair)}</dd></>}
        </dl>
      </div>
    </>
  );
}
