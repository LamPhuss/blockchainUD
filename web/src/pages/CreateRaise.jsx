import { useMemo, useState } from 'react';
import { useReads } from '../lib/reads.js';
import { parseEther, parseEventLogs, zeroHash } from 'viem';
import { useApp, useTx } from '../lib/app.jsx';
import { ABI } from '../lib/chain.js';
import { navigate } from '../router.jsx';
import { NeedWallet } from '../components/Gate.jsx';
import { Field, isAmount } from '../components/Field.jsx';
import { fmtBnb, toLocalInput, fromLocalInput, pct } from '../lib/format.js';
import { useChainNow } from '../lib/time.js';

const HOUR = 3600;
const nowSec = () => Math.floor(Date.now() / 1000);
const num = (v) => Number(String(v || '0').replace(/,/g, '')) || 0;

function defaults() {
  const t = nowSec();
  return {
    name: '', symbol: '', saleTokens: '1000000', liquidityTokens: '500000', creatorTokens: '0',
    opensAt: toLocalInput(t + HOUR), closesAt: toLocalInput(t + 3 * 24 * HOUR), launchHours: '48',
    softCap: '5', hardCap: '20', publicCap: '0', liquidityPct: '70',
  };
}

/** Field errors, or {} when the form can be sent. */
function validate(f, feeBps, now) {
  const e = {};
  if (!f.name.trim() || f.name.length > 40) e.name = '1 to 40 characters';
  if (!/^[A-Z0-9]{1,11}$/.test(f.symbol)) e.symbol = '1 to 11 capital letters or digits';
  for (const k of ['saleTokens', 'liquidityTokens']) if (!isAmount(f[k])) e[k] = 'a positive number';
  if (!isAmount(f.creatorTokens, { allowZero: true })) e.creatorTokens = 'a number (0 for none)';
  const supply = num(f.saleTokens) + num(f.liquidityTokens) + num(f.creatorTokens);
  if (!e.creatorTokens && num(f.creatorTokens) > supply * 0.25) e.creatorTokens = 'at most 25% of the total supply';
  const o = fromLocalInput(f.opensAt), c = fromLocalInput(f.closesAt);
  if (!o || o < now + 180) e.opensAt = 'at least a few minutes from now';
  if (!c || c <= o) e.closesAt = 'after the opening';
  const lh = Number(f.launchHours);
  if (!(Number.isInteger(lh) && lh >= 1 && lh <= 168)) e.launchHours = '1 to 168 hours';
  if (!isAmount(f.softCap) || num(f.softCap) < 0.1) e.softCap = 'at least 0.1 BNB';
  if (!isAmount(f.hardCap) || num(f.hardCap) < num(f.softCap)) e.hardCap = 'at least the soft cap';
  if (!isAmount(f.publicCap, { allowZero: true }) || num(f.publicCap) > num(f.hardCap)) e.publicCap = '0 to the hard cap';
  const lp = Number(f.liquidityPct);
  if (!(lp >= 50 && lp + feeBps / 100 <= 100)) e.liquidityPct = `50 to ${100 - feeBps / 100}%`;
  return e;
}

export function CreateRaise() {
  const { contracts, network, toast } = useApp();
  const { run, busy } = useTx();
  const [f, setF] = useState(defaults);
  const [touched, setTouched] = useState(false);
  const set = (k) => (ev) => setF({ ...f, [k]: k === 'symbol' ? ev.target.value.toUpperCase() : ev.target.value });

  const factory = { address: contracts.launchFactory, abi: ABI.launchFactory };
  const { data: fees } = useReads(['fees', factory.address], [{ ...factory, functionName: 'feeBps' }, { ...factory, functionName: 'createFee' }]);
  const feeBps = Number(fees?.[0] ?? 0);
  const createFee = fees?.[1] ?? 0n;

  const now = useChainNow();
  const errors = useMemo(() => validate(f, feeBps, now), [f, feeBps, now]);
  const ok = Object.keys(errors).length === 0;
  const err = (k) => (touched ? errors[k] : undefined);

  // what buyers see: the sale price at the hard cap, and the pool price at launch
  const salePrice = num(f.hardCap) / Math.max(1, num(f.saleTokens));
  const poolPrice = (num(f.hardCap) * num(f.liquidityPct) / 100) / Math.max(1, num(f.liquidityTokens));
  const poolBelowSale = poolPrice < salePrice * 0.98;

  const submit = async (ev) => {
    ev.preventDefault();
    setTouched(true);
    if (!fees) return toast('Still reading the platform fee. Try again in a second.', { kind: 'err' });
    if (!ok) return toast('Fix the highlighted fields first.', { kind: 'err' });
    const o = fromLocalInput(f.opensAt), c = fromLocalInput(f.closesAt);
    const receipt = await run({
      ...factory, functionName: 'createRaise', value: createFee,
      args: [{
        name: f.name.trim(), symbol: f.symbol,
        saleTokens: parseEther(f.saleTokens), liquidityTokens: parseEther(f.liquidityTokens), creatorTokens: parseEther(f.creatorTokens || '0'),
        opensAt: BigInt(o), closesAt: BigInt(c), launchWindow: BigInt(Number(f.launchHours) * HOUR),
        softCap: parseEther(f.softCap), hardCap: parseEther(f.hardCap), publicCap: parseEther(f.publicCap || '0'),
        liquidityBps: Math.round(Number(f.liquidityPct) * 100), merkleRoot: zeroHash, maxFeeBps: feeBps,
      }],
    }, { done: 'Raise created. Now add your whitelist.' });
    if (!receipt) return;
    const [created] = parseEventLogs({ abi: ABI.launchFactory, logs: receipt.logs, eventName: 'RaiseCreated' });
    if (created) navigate(`/p/${created.args.raise.toLowerCase()}/manage`);
  };

  return (
    <div className="wrap" style={{ maxWidth: 860 }}>
      <p className="kicker"><i />Launch a token</p>
      <h1 style={{ font: '900 clamp(34px,5vw,60px)/1 var(--display)', letterSpacing: '-0.045em', margin: '10px 0 10px' }}>New token raise</h1>
      <p className="muted" style={{ marginBottom: 28 }}>One transaction creates your token and its raise. You add the whitelist right after.</p>
      <NeedWallet text="Connect the wallet that will own this raise.">
        <form className="form panel panel--sun" onSubmit={submit} noValidate>
          <div className="form__row">
            <Field label="Token name" value={f.name} onChange={set('name')} placeholder="Ink Protocol" maxLength={40} error={err('name')} />
            <Field label="Symbol" value={f.symbol} onChange={set('symbol')} placeholder="INK" maxLength={11} error={err('symbol')} />
          </div>

          <div className="formsec">
            <h4>Supply</h4>
            <div className="form__row">
              <Field label="For contributors" value={f.saleTokens} onChange={set('saleTokens')} inputMode="decimal" error={err('saleTokens')} hint="Shared by everyone who commits" />
              <Field label="For the pool" value={f.liquidityTokens} onChange={set('liquidityTokens')} inputMode="decimal" error={err('liquidityTokens')} hint="Paired with BNB on PancakeSwap at launch" />
            </div>
            <Field label="For you (creator)" value={f.creatorTokens} onChange={set('creatorTokens')} inputMode="decimal" error={err('creatorTokens')} hint="Sent to your wallet now. At most 25% of the supply." />
          </div>

          <div className="formsec">
            <h4>Raise</h4>
            <div className="form__row">
              <Field label="Soft cap (BNB)" value={f.softCap} onChange={set('softCap')} inputMode="decimal" error={err('softCap')} hint="Below this everyone is refunded" />
              <Field label="Hard cap (BNB)" value={f.hardCap} onChange={set('hardCap')} inputMode="decimal" error={err('hardCap')} hint="Commits above it are shared out and refunded" />
            </div>
            <div className="form__row">
              <Field label="Public cap per wallet (BNB)" value={f.publicCap} onChange={set('publicCap')} inputMode="decimal" error={err('publicCap')} hint="0 = whitelist only. Otherwise anyone may commit up to this." />
              <Field label="Share of the BNB into the pool (%)" value={f.liquidityPct} onChange={set('liquidityPct')} inputMode="decimal" error={err('liquidityPct')} hint={`At least 50%. Platform fee ${pct(feeBps)}, the rest goes to you.`} />
            </div>
          </div>

          <div className="formsec">
            <h4>Dates</h4>
            <div className="form__row">
              <Field label="Opens" type="datetime-local" value={f.opensAt} onChange={set('opensAt')} error={err('opensAt')} />
              <Field label="Closes" type="datetime-local" value={f.closesAt} onChange={set('closesAt')} error={err('closesAt')} />
            </div>
            <Field label="Launch window (hours after the close)" value={f.launchHours} onChange={set('launchHours')} inputMode="numeric" error={err('launchHours')} hint="Anyone can launch in this window. After it, everyone can take a refund." />
          </div>

          <div className="note">
            Sale price at the hard cap: <b className="mono">{salePrice.toPrecision(4)} BNB</b> per token.
            Pool price at launch: <b className="mono">{poolPrice.toPrecision(4)} BNB</b>. Liquidity tokens are burned with the pool, nobody can pull them.
          </div>
          {poolBelowSale && <div className="note note--warn">The pool opens below the sale price: contributors would start at a loss. Add BNB to the pool or put fewer tokens in it.</div>}

          <div className="actions">
            <button className="btn btn--ink" disabled={busy || !fees}><span className="btn__mark" />{busy ? 'Creating…' : 'Create raise'}</button>
            <span className="muted mono" style={{ fontSize: 12.5 }}>Creation fee {fmtBnb(createFee)} {network.currency} + gas</span>
          </div>
        </form>
      </NeedWallet>
    </div>
  );
}
