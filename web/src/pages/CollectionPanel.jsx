import { useMemo, useState } from 'react';
import { useAccount, useBalance } from 'wagmi';
import { parseEther } from 'viem';
import { useApp, useTx } from '../lib/app.jsx';
import { ABI } from '../lib/chain.js';
import { useReads, useEvents, useRefresh } from '../lib/reads.js';
import { useProof } from '../lib/queries.js';
import { InkBar } from '../components/InkBar.jsx';
import { NeedWallet } from '../components/Gate.jsx';
import { Field, isAmount } from '../components/Field.jsx';
import { Seal } from '../components/Seal.jsx';
import { fmtBnb, fmtDate, untilText, pct } from '../lib/format.js';
import { useChainNow } from '../lib/time.js';

const FIELDS = ['totalSupply', 'maxSupply', 'whitelistPrice', 'publicPrice', 'whitelistStart', 'publicStart', 'maxPerWallet', 'owner', 'feeOwed', 'metadataFrozen', 'feeBps'];

function MintBox({ project, s, me, proof, now }) {
  const { network } = useApp();
  const { run, busy } = useTx();
  const refresh = useRefresh();
  const [qty, setQty] = useState('1');
  const wlOpen = s.whitelistStart > 0n && now >= Number(s.whitelistStart);
  const pubOpen = s.publicStart > 0n && now >= Number(s.publicStart);
  const listed = proof?.listed && proof?.inSync;
  const wlLeft = listed ? Number(proof.amount) - Number(me?.wlMinted ?? 0n) : 0;
  const pubLeft = s.maxPerWallet === 0 ? 50 : s.maxPerWallet - Number(me?.pubMinted ?? 0n);
  const supplyLeft = Number(s.maxSupply - s.totalSupply);
  if (supplyLeft <= 0) return <p className="muted">Sold out. Look for one on the market below.</p>;

  const n = Number(qty);
  const mint = (wl) => async () => {
    const price = wl ? s.whitelistPrice : s.publicPrice;
    const req = wl
      ? { functionName: 'mintWhitelist', args: [BigInt(n), BigInt(proof.amount), proof.proof] }
      : { functionName: 'mintPublic', args: [BigInt(n)] };
    if (await run({ address: project.address, abi: ABI.collection, ...req, value: price * BigInt(n) }, { done: `Minted ${n}` })) refresh();
  };
  const okQty = (max) => Number.isInteger(n) && n >= 1 && n <= Math.min(max, supplyLeft, 50);
  const canWl = wlOpen && wlLeft > 0;
  const canPub = pubOpen && pubLeft > 0;
  return (
    <div className="form">
      {(canWl || canPub) && <Field label="How many" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" />}
      <div className="actions">
        {wlOpen && wlLeft > 0 && (
          <button className="btn btn--ink" disabled={busy || !okQty(wlLeft)} onClick={mint(true)}>
            <span className="btn__mark" />Whitelist mint ({fmtBnb(s.whitelistPrice * BigInt(okQty(wlLeft) ? n : 1))} {network.currency})
          </button>
        )}
        {pubOpen && pubLeft > 0 && (
          <button className={`btn ${wlOpen && wlLeft > 0 ? 'btn--line' : 'btn--ink'}`} disabled={busy || !okQty(pubLeft)} onClick={mint(false)}>
            Public mint ({fmtBnb(s.publicPrice * BigInt(okQty(pubLeft) ? n : 1))} {network.currency})
          </button>
        )}
      </div>
      {listed && <p className="muted" style={{ margin: 0 }}>On the whitelist: {wlLeft} of {proof.amount} left.</p>}
      {proof?.listed && !proof?.inSync && <div className="note note--warn">You are on the list, but the creator has not sealed it on chain yet.</div>}
      {!wlOpen && !pubOpen && <p className="muted" style={{ margin: 0 }}>Mint opens {fmtDate(s.whitelistStart || s.publicStart)} ({untilText(Number(s.whitelistStart || s.publicStart) - now + Date.now() / 1000) ?? 'soon'}).</p>}
      {wlOpen && !pubOpen && !listed && !proof?.listed && <p className="muted" style={{ margin: 0 }}>This wallet is not on the whitelist. {s.publicStart > 0n ? `The public mint opens ${fmtDate(s.publicStart)}.` : 'There is no public mint.'}</p>}
      {listed && wlLeft <= 0 && !canPub && <p className="muted" style={{ margin: 0 }}>You minted your whole whitelist allowance.</p>}
    </div>
  );
}

/** Tokens this wallet received from the collection that it still holds. */
function useOwned(project, account) {
  const transfers = useEvents(['owned', project.address, account], { address: project.address, abi: ABI.collection, eventName: 'Transfer', args: { to: account }, fromBlock: BigInt(project.block) }, { enabled: !!account });
  const ids = useMemo(() => [...new Set((transfers.data || []).map((l) => l.args.tokenId))].sort((a, b) => Number(a - b)), [transfers.data]);
  const owners = useReads(['owners', project.address, account, ids.join(',')], ids.map((id) => ({ address: project.address, abi: ABI.collection, functionName: 'ownerOf', args: [id] })), { enabled: ids.length > 0 });
  return ids.filter((id, i) => owners.data?.[i]?.toLowerCase() === account?.toLowerCase());
}

/** Live listings of this collection on the Sealpad market. */
function useListings(project, market) {
  const ev = useEvents(['listed', project.address], { address: market, abi: ABI.market, eventName: 'Listed', args: { collection: project.address }, fromBlock: BigInt(project.block) });
  const ids = useMemo(() => [...new Set((ev.data || []).map((l) => l.args.tokenId))], [ev.data]);
  const failed = ev.isError;
  const calls = ids.flatMap((id) => [
    { address: market, abi: ABI.market, functionName: 'listings', args: [project.address, id] },
    { address: market, abi: ABI.market, functionName: 'isLive', args: [project.address, id] },
  ]);
  const r = useReads(['listings', project.address, ids.join(',')], calls, { enabled: ids.length > 0 });
  const items = ids.map((id, i) => ({ id, seller: r.data?.[2 * i]?.[0], price: r.data?.[2 * i]?.[1], live: r.data?.[2 * i + 1] }))
    .filter((l) => l.live).sort((a, b) => (a.price < b.price ? -1 : a.price > b.price ? 1 : 0));
  return { items, failed: failed || r.isError };
}

function Market({ project, owned, account }) {
  const { contracts, network } = useApp();
  const { run, busy } = useTx();
  const refresh = useRefresh();
  const { items: listings, failed: listingsFailed } = useListings(project, contracts.market);
  const approved = useReads(['approved', project.address, account], [{ address: project.address, abi: ABI.collection, functionName: 'isApprovedForAll', args: [account, contracts.market] }], { enabled: !!account });
  const [prices, setPrices] = useState({});
  const mine = new Map(listings.filter((l) => l.seller?.toLowerCase() === account?.toLowerCase()).map((l) => [String(l.id), l]));
  const mk = (functionName, args, done, value) => async () => { if (await run({ address: contracts.market, abi: ABI.market, functionName, args, value }, { done })) refresh(); };
  const approve = async () => { if (await run({ address: project.address, abi: ABI.collection, functionName: 'setApprovalForAll', args: [contracts.market, true] }, { done: 'Market approved' })) refresh(); };

  return (
    <>
      <div className="panel">
        <h3>For sale</h3>
        {listingsFailed && <div className="note note--warn">Could not read the listings from the chain. Retrying…</div>}
        {!listings.length && !listingsFailed && <p className="muted" style={{ margin: 0 }}>Nothing listed yet.</p>}
        <div className="tiles">
          {listings.map((l) => (
            <div className="tile" key={String(l.id)}>
              <div className="tile__img"><Seal chars={project.symbol.slice(0, 2)} size={64} seed={Number(l.id) + 11} /></div>
              <span className="tile__id">#{String(l.id)}</span>
              <span className="mono">{fmtBnb(l.price)} {network.currency}</span>
              {l.seller?.toLowerCase() !== account?.toLowerCase()
                ? <button className="btn btn--ink btn--sm" disabled={busy || !account} onClick={mk('buy', [project.address, l.id], `Bought #${l.id}`, l.price)}>Buy</button>
                : <span className="muted mono" style={{ fontSize: 12 }}>your listing</span>}
            </div>
          ))}
        </div>
      </div>
      {account && owned.length > 0 && (
        <div className="panel">
          <h3>Your NFTs</h3>
          {!approved.data?.[0] && <div className="actions" style={{ marginBottom: 14 }}><button className="btn btn--line btn--sm" disabled={busy} onClick={approve}>Allow the market to sell for you</button><span className="muted" style={{ fontSize: 13 }}>Once per collection. Your NFTs stay in your wallet until sold.</span></div>}
          <div className="tiles">
            {owned.map((id) => {
              const l = mine.get(String(id));
              const p = prices[id] ?? '';
              return (
                <div className="tile" key={String(id)}>
                  <div className="tile__img"><Seal chars={project.symbol.slice(0, 2)} size={64} seed={Number(id) + 11} /></div>
                  <span className="tile__id">#{String(id)}</span>
                  {l ? (
                    <>
                      <span className="mono">listed {fmtBnb(l.price)}</span>
                      <button className="btn btn--line btn--sm" disabled={busy} onClick={mk('cancel', [project.address, id], 'Listing cancelled')}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <input className="input" value={p} onChange={(e) => setPrices({ ...prices, [id]: e.target.value })} placeholder={`price ${network.currency}`} inputMode="decimal" aria-label={`Price for #${id}`} />
                      <button className="btn btn--ink btn--sm" disabled={busy || !approved.data?.[0] || !isAmount(p)} onClick={mk('list', [project.address, id, isAmount(p) ? parseEther(p) : 0n], `Listed #${id}`)}>List</button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

export function CollectionPanel({ project }) {
  const { address: account } = useAccount();
  const { network } = useApp();
  const { run, busy } = useTx();
  const refresh = useRefresh();
  const c = { address: project.address, abi: ABI.collection };
  const base = useReads(['col', project.address], FIELDS.map((functionName) => ({ ...c, functionName })));
  const mine = useReads(['col-me', project.address, account], [
    { ...c, functionName: 'whitelistMinted', args: [account] }, { ...c, functionName: 'publicMinted', args: [account] },
  ], { enabled: !!account });
  const { data: proof } = useProof(project.address, account);
  const { data: bal } = useBalance({ address: project.address });
  const owned = useOwned(project, account);
  const now = useChainNow();
  if (!base.data) return <div className="panel">{base.error ? `Cannot read the collection from the chain (${base.error.shortMessage || base.error.message}). Retrying…` : 'Reading the collection from the chain…'}</div>;
  const s = Object.fromEntries(FIELDS.map((f, i) => [f, base.data[i]]));
  const me = mine.data ? { wlMinted: mine.data[0], pubMinted: mine.data[1] } : null;
  const isOwner = account && s.owner.toLowerCase() === account.toLowerCase();
  const proceeds = bal ? bal.value - s.feeOwed : 0n;

  return (
    <>
      <div className="panel panel--sun">
        <div className="actions" style={{ justifyContent: 'space-between' }}>
          <span className="badge badge--live">{fmtBnb(s.whitelistPrice)} / {fmtBnb(s.publicPrice)} {network.currency}</span>
          <span className="mono muted" style={{ fontSize: 12.5 }}>{String(s.totalSupply)} / {String(s.maxSupply)} minted</span>
        </div>
        <InkBar value={Number(s.totalSupply)} max={Number(s.maxSupply)} seed={parseInt(project.address.slice(2, 8), 16)} />
        <div className="inkrow"><span>whitelist {fmtDate(s.whitelistStart)}</span><span>public {s.publicStart > 0n ? fmtDate(s.publicStart) : 'none'}</span></div>
      </div>
      <div className="panel">
        <h3>Mint</h3>
        <NeedWallet text="Connect your wallet to mint."><MintBox project={project} s={s} me={me} proof={proof} now={now} /></NeedWallet>
      </div>
      <Market project={project} owned={owned} account={account} />
      {isOwner && (
        <div className="panel">
          <h3>Mint income</h3>
          <p className="muted">{fmtBnb(proceeds)} {network.currency} for you, {fmtBnb(s.feeOwed)} platform fee ({pct(s.feeBps)}).</p>
          <button className="btn btn--ink btn--sm" disabled={busy || proceeds <= 0n} onClick={async () => { if (await run({ ...c, functionName: 'withdraw' }, { done: 'Withdrawn to your wallet' })) refresh(); }}>Withdraw</button>
        </div>
      )}
    </>
  );
}
