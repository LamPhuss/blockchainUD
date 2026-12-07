import { useMemo, useState } from 'react';
import { useReads } from '../lib/reads.js';
import { parseEther, parseEventLogs, zeroHash } from 'viem';
import { useApp, useTx } from '../lib/app.jsx';
import { ABI } from '../lib/chain.js';
import { navigate } from '../router.jsx';
import { NeedWallet } from '../components/Gate.jsx';
import { Field, isAmount } from '../components/Field.jsx';
import { fmtBnb, toLocalInput, fromLocalInput, pct } from '../lib/format.js';

const nowSec = () => Math.floor(Date.now() / 1000);

function defaults() {
  const t = nowSec();
  return {
    name: '', symbol: '', baseURI: '', maxSupply: '1000', whitelistPrice: '0.05', publicPrice: '0.08',
    whitelistStart: toLocalInput(t + 3600), publicStart: toLocalInput(t + 2 * 86400), publicOn: true, maxPerWallet: '5', royaltyPct: '5',
  };
}

function validate(f) {
  const e = {};
  if (!f.name.trim() || f.name.length > 40) e.name = '1 to 40 characters';
  if (!/^[A-Z0-9]{1,11}$/.test(f.symbol)) e.symbol = '1 to 11 capital letters or digits';
  if (f.baseURI && !/^(ipfs:\/\/|https:\/\/)\S+$/.test(f.baseURI)) e.baseURI = 'starts with ipfs:// or https://';
  const n = Number(f.maxSupply);
  if (!(Number.isInteger(n) && n >= 1 && n <= 1_000_000)) e.maxSupply = '1 to 1,000,000';
  if (!isAmount(f.whitelistPrice, { allowZero: true })) e.whitelistPrice = 'a price in BNB (0 = free)';
  if (f.publicOn && !isAmount(f.publicPrice, { allowZero: true })) e.publicPrice = 'a price in BNB (0 = free)';
  const w = fromLocalInput(f.whitelistStart), p = fromLocalInput(f.publicStart);
  if (!w) e.whitelistStart = 'pick a date';
  if (f.publicOn && (!p || p < w)) e.publicStart = 'on or after the whitelist start';
  const m = Number(f.maxPerWallet);
  if (!(Number.isInteger(m) && m >= 0 && m <= 100_000)) e.maxPerWallet = '0 (no limit) or more';
  const r = Number(f.royaltyPct);
  if (!(r >= 0 && r <= 10)) e.royaltyPct = '0 to 10%';
  return e;
}

export function CreateCollection() {
  const { contracts, network, toast } = useApp();
  const { run, busy } = useTx();
  const [f, setF] = useState(defaults);
  const [touched, setTouched] = useState(false);
  const set = (k) => (ev) => setF({ ...f, [k]: ev.target.type === 'checkbox' ? ev.target.checked : k === 'symbol' ? ev.target.value.toUpperCase() : ev.target.value });

  const factory = { address: contracts.collectionFactory, abi: ABI.collectionFactory };
  const { data: fees } = useReads(['fees', factory.address], [{ ...factory, functionName: 'feeBps' }, { ...factory, functionName: 'createFee' }]);
  const feeBps = Number(fees?.[0] ?? 0);
  const createFee = fees?.[1] ?? 0n;
  const errors = useMemo(() => validate(f), [f]);
  const err = (k) => (touched ? errors[k] : undefined);

  const submit = async (ev) => {
    ev.preventDefault();
    setTouched(true);
    if (!fees) return toast('Still reading the platform fee. Try again in a second.', { kind: 'err' });
    if (Object.keys(errors).length) return toast('Fix the highlighted fields first.', { kind: 'err' });
    const receipt = await run({
      ...factory, functionName: 'createCollection', value: createFee,
      args: [{
        name: f.name.trim(), symbol: f.symbol, baseURI: f.baseURI.trim(), maxSupply: BigInt(f.maxSupply),
        whitelistPrice: parseEther(f.whitelistPrice || '0'), publicPrice: parseEther(f.publicOn ? f.publicPrice || '0' : '0'),
        whitelistStart: BigInt(fromLocalInput(f.whitelistStart)), publicStart: BigInt(f.publicOn ? fromLocalInput(f.publicStart) : 0),
        maxPerWallet: Number(f.maxPerWallet), royaltyBps: Math.round(Number(f.royaltyPct) * 100), merkleRoot: zeroHash, maxFeeBps: feeBps,
      }],
    }, { done: 'Collection created. Now add your whitelist.' });
    if (!receipt) return;
    const [created] = parseEventLogs({ abi: ABI.collectionFactory, logs: receipt.logs, eventName: 'CollectionCreated' });
    if (created) navigate(`/p/${created.args.collection.toLowerCase()}/manage`);
  };

  return (
    <div className="wrap" style={{ maxWidth: 860 }}>
      <p className="kicker"><i />Launch NFTs</p>
      <h1 style={{ font: '900 clamp(34px,5vw,60px)/1 var(--display)', letterSpacing: '-0.045em', margin: '10px 0 10px' }}>New NFT collection</h1>
      <p className="muted" style={{ marginBottom: 28 }}>Whitelist mint first, then an optional public mint. Holders can resell on the Sealpad market.</p>
      <NeedWallet text="Connect the wallet that will own this collection.">
        <form className="form panel panel--sun" onSubmit={submit} noValidate>
          <div className="form__row">
            <Field label="Collection name" value={f.name} onChange={set('name')} placeholder="Ink Seals" maxLength={40} error={err('name')} />
            <Field label="Symbol" value={f.symbol} onChange={set('symbol')} placeholder="SEAL" maxLength={11} error={err('symbol')} />
          </div>
          <Field label="Metadata link" value={f.baseURI} onChange={set('baseURI')} placeholder="ipfs://bafy…/" error={err('baseURI')}
            hint="A folder ending in / (token 1 = …/1) or one file for every token. You can change it until you freeze it." />
          <div className="form__row">
            <Field label="Supply" value={f.maxSupply} onChange={set('maxSupply')} inputMode="numeric" error={err('maxSupply')} />
            <Field label="Royalty on resales (%)" value={f.royaltyPct} onChange={set('royaltyPct')} inputMode="decimal" error={err('royaltyPct')} hint="Paid to you on Sealpad market sales. At most 10%." />
          </div>

          <div className="formsec">
            <h4>Whitelist mint</h4>
            <div className="form__row">
              <Field label="Opens" type="datetime-local" value={f.whitelistStart} onChange={set('whitelistStart')} error={err('whitelistStart')} />
              <Field label="Price (BNB)" value={f.whitelistPrice} onChange={set('whitelistPrice')} inputMode="decimal" error={err('whitelistPrice')} hint="Each wallet mints up to the amount you give it on the list" />
            </div>
          </div>

          <div className="formsec">
            <h4>Public mint</h4>
            <label className="actions" style={{ marginBottom: 12 }}><input type="checkbox" checked={f.publicOn} onChange={set('publicOn')} /> Open a public mint after the whitelist</label>
            {f.publicOn && (
              <div className="form__row">
                <Field label="Opens" type="datetime-local" value={f.publicStart} onChange={set('publicStart')} error={err('publicStart')} />
                <Field label="Price (BNB)" value={f.publicPrice} onChange={set('publicPrice')} inputMode="decimal" error={err('publicPrice')} />
              </div>
            )}
            {f.publicOn && <Field label="Most per wallet" value={f.maxPerWallet} onChange={set('maxPerWallet')} inputMode="numeric" error={err('maxPerWallet')} hint="0 = no limit (at most 50 per transaction)" />}
          </div>

          <div className="note">Mint income stays in the collection until you withdraw it. Sealpad keeps {pct(feeBps)} of it.</div>
          <div className="actions">
            <button className="btn btn--ink" disabled={busy || !fees}><span className="btn__mark" />{busy ? 'Creating…' : 'Create collection'}</button>
            <span className="muted mono" style={{ fontSize: 12.5 }}>Creation fee {fmtBnb(createFee)} {network.currency} + gas</span>
          </div>
        </form>
      </NeedWallet>
    </div>
  );
}
