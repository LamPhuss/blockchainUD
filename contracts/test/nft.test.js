const { expect } = require('chai');
const { ethers } = require('hardhat');
const { time, loadFixture } = require('@nomicfoundation/hardhat-toolbox/network-helpers');
const { StandardMerkleTree } = require('@openzeppelin/merkle-tree');

const E = (n) => ethers.parseEther(String(n));
const HOUR = 3600;

async function deploy() {
  const [owner, fee, creator, a, b, c] = await ethers.getSigners();
  const factory = await (await ethers.getContractFactory('SealCollectionFactory')).deploy(owner.address, fee.address, 500, 0);
  const market = await (await ethers.getContractFactory('SealMarket')).deploy(await factory.getAddress(), owner.address, fee.address, 250);
  return { owner, fee, creator, a, b, c, factory, market };
}

const allowlist = (entries) => StandardMerkleTree.of(entries.map(([x, n]) => [x, String(n)]), ['address', 'uint256']);
const proofOf = (tree, addr) => {
  for (const [i, v] of tree.entries()) if (v[0].toLowerCase() === addr.toLowerCase()) return { n: v[1], proof: tree.getProof(i) };
  return null;
};

async function createCollection(env, over = {}) {
  const now = await time.latest();
  const params = {
    name: 'Seals', symbol: 'SEAL', baseURI: 'ipfs://cid/', maxSupply: 5,
    whitelistPrice: E('0.1'), publicPrice: E('0.2'),
    whitelistStart: now + HOUR, publicStart: now + 3 * HOUR, maxPerWallet: 2, royaltyBps: 500,
    merkleRoot: ethers.ZeroHash, maxFeeBps: 500, ...over,
  };
  const rc = await (await env.factory.connect(env.creator).createCollection(params)).wait();
  const ev = rc.logs.map((l) => env.factory.interface.parseLog(l)).find((x) => x?.name === 'CollectionCreated');
  return ethers.getContractAt('SealCollection', ev.args.collection);
}

describe('SealCollection', () => {
  it('whitelist mint: allowance, price, phases; public mint: per-wallet limit; sold out', async () => {
    const env = await loadFixture(deploy);
    const tree = allowlist([[env.a.address, 2], [env.b.address, 1]]);
    const col = await createCollection(env, { merkleRoot: tree.root });
    expect(await col.owner()).to.equal(env.creator.address);
    const pa = proofOf(tree, env.a.address);
    await expect(col.connect(env.a).mintWhitelist(1, pa.n, pa.proof, { value: E('0.1') })).to.be.revertedWithCustomError(col, 'NotOpen');
    await time.increase(HOUR);
    await expect(col.connect(env.a).mintWhitelist(1, pa.n, pa.proof, { value: E('0.2') })).to.be.revertedWithCustomError(col, 'WrongPayment');
    await col.connect(env.a).mintWhitelist(2, pa.n, pa.proof, { value: E('0.2') });
    await expect(col.connect(env.a).mintWhitelist(1, pa.n, pa.proof, { value: E('0.1') })).to.be.revertedWithCustomError(col, 'OverLimit');
    await expect(col.connect(env.c).mintWhitelist(1, pa.n, pa.proof, { value: E('0.1') })).to.be.revertedWithCustomError(col, 'InvalidProof');
    await expect(col.connect(env.c).mintPublic(1, { value: E('0.2') })).to.be.revertedWithCustomError(col, 'NotOpen');
    expect(await col.ownerOf(1)).to.equal(env.a.address);
    expect(await col.ownerOf(2)).to.equal(env.a.address);

    await time.increase(2 * HOUR);
    await col.connect(env.c).mintPublic(2, { value: E('0.4') });
    await expect(col.connect(env.c).mintPublic(1, { value: E('0.2') })).to.be.revertedWithCustomError(col, 'OverLimit');
    await expect(col.connect(env.b).mintPublic(2, { value: E('0.4') })).to.be.revertedWithCustomError(col, 'SoldOut');
    await col.connect(env.b).mintPublic(1, { value: E('0.2') });
    expect(await col.totalSupply()).to.equal(5);
  });

  it('proceeds: platform fee set aside per mint, the rest to the creator', async () => {
    const env = await loadFixture(deploy);
    const col = await createCollection(env, { whitelistStart: 0, publicStart: (await time.latest()) + 10 });
    await time.increase(20);
    await col.connect(env.a).mintPublic(2, { value: E('0.4') });
    expect(await col.feeOwed()).to.equal(E('0.02')); // 5%
    await expect(col.connect(env.b).withdraw()).to.changeEtherBalances([env.creator, env.fee], [E('0.38'), 0n]);
    await expect(col.connect(env.b).withdrawFee()).to.changeEtherBalances([env.creator, env.fee], [0n, E('0.02')]);
    await expect(col.withdraw()).to.be.revertedWithCustomError(col, 'NothingToWithdraw');
    await expect(col.withdrawFee()).to.be.revertedWithCustomError(col, 'NothingToWithdraw');
  });

  it('ownership cannot be renounced (proceeds would burn); at most 50 per mint transaction', async () => {
    const env = await loadFixture(deploy);
    const col = await createCollection(env, { maxSupply: 100, whitelistStart: 0, publicStart: (await time.latest()) + 10, maxPerWallet: 0, publicPrice: 0 });
    await expect(col.connect(env.creator).renounceOwnership()).to.be.revertedWithCustomError(col, 'CannotRenounce');
    await time.increase(20);
    await expect(col.connect(env.a).mintPublic(51)).to.be.revertedWithCustomError(col, 'OverLimit');
    await col.connect(env.a).mintPublic(50);
  });

  it('a platform fee above the creator limit is refused at creation', async () => {
    const env = await loadFixture(deploy);
    await expect(createCollection(env, { maxFeeBps: 100 })).to.be.revertedWithCustomError(env.factory, 'InvalidFee');
  });

  it('metadata: folder or single file, settable until frozen; royalty for the creator', async () => {
    const env = await loadFixture(deploy);
    const col = await createCollection(env, { whitelistStart: 0, publicStart: (await time.latest()) + 10 });
    await time.increase(20);
    await col.connect(env.a).mintPublic(1, { value: E('0.2') });
    expect(await col.tokenURI(1)).to.equal('ipfs://cid/1');
    await col.connect(env.creator).setBaseURI('ipfs://one.json');
    expect(await col.tokenURI(1)).to.equal('ipfs://one.json');
    await expect(col.connect(env.a).setBaseURI('x')).to.be.revertedWithCustomError(col, 'OwnableUnauthorizedAccount');
    await col.connect(env.creator).freezeMetadata();
    await expect(col.connect(env.creator).setBaseURI('x')).to.be.revertedWithCustomError(col, 'Frozen');
    const [to, amt] = await col.royaltyInfo(1, E(1));
    expect(to).to.equal(env.creator.address);
    expect(amt).to.equal(E('0.05'));
  });

  it('rejects bad configs', async () => {
    const env = await loadFixture(deploy);
    const art = await ethers.getContractFactory('SealCollection');
    await expect(createCollection(env, { maxSupply: 0 })).to.be.revertedWithCustomError(art, 'InvalidConfig');
    await expect(createCollection(env, { royaltyBps: 1500 })).to.be.revertedWithCustomError(art, 'InvalidConfig');
  });
});

describe('SealMarket', () => {
  async function minted() {
    const env = await loadFixture(deploy);
    const col = await createCollection(env, { whitelistStart: 0, publicStart: (await time.latest()) + 10, maxPerWallet: 0 });
    await time.increase(20);
    await col.connect(env.a).mintPublic(3, { value: E('0.6') });
    return { ...env, col };
  }

  it('list, buy: the NFT moves, royalty + fee + seller are paid', async () => {
    const env = await minted();
    const { col, market, a, b, creator, fee } = env;
    const m = await market.getAddress();
    await expect(market.connect(a).list(col, 1, E(1))).to.be.revertedWithCustomError(market, 'NotApproved');
    await col.connect(a).setApprovalForAll(m, true);
    await market.connect(a).list(col, 1, E(1));
    expect(await market.isLive(col, 1)).to.equal(true);
    await expect(market.connect(b).buy(col, 1, { value: E('0.5') })).to.be.revertedWithCustomError(market, 'WrongPayment');
    await expect(market.connect(b).buy(col, 1, { value: E(1) }))
      .to.changeEtherBalances([a, creator, fee], [E('0.925'), E('0.05'), E('0.025')]);
    expect(await col.ownerOf(1)).to.equal(b.address);
    await expect(market.connect(b).buy(col, 1, { value: E(1) })).to.be.revertedWithCustomError(market, 'NotListed');
  });

  it('only Sealpad collections, only the owner lists', async () => {
    const env = await minted();
    const { col, market, a, b } = env;
    const other = await (await ethers.getContractFactory('SealCollection')).deploy({
      name: 'X', symbol: 'X', baseURI: '', creator: a.address, feeRecipient: a.address, maxSupply: 1,
      whitelistPrice: 0, publicPrice: 0, whitelistStart: 0, publicStart: 0, maxPerWallet: 0, royaltyBps: 0, feeBps: 0, merkleRoot: ethers.ZeroHash,
    });
    await expect(market.connect(a).list(other, 1, E(1))).to.be.revertedWithCustomError(market, 'NotSealCollection');
    await col.connect(a).setApprovalForAll(await market.getAddress(), true);
    await expect(market.connect(b).list(col, 1, E(1))).to.be.revertedWithCustomError(market, 'NotTokenOwner');
  });

  it('a listing dies when the token moves; anyone can clear it; the seller can cancel', async () => {
    const env = await minted();
    const { col, market, a, b, c } = env;
    await col.connect(a).setApprovalForAll(await market.getAddress(), true);
    await market.connect(a).list(col, 1, E(1));
    await market.connect(a).list(col, 2, E(1));
    await col.connect(a).transferFrom(a.address, c.address, 1);
    expect(await market.isLive(col, 1)).to.equal(false);
    await expect(market.connect(b).buy(col, 1, { value: E(1) })).to.be.revertedWithCustomError(market, 'NotListed');
    await expect(market.connect(b).cancel(col, 2)).to.be.revertedWithCustomError(market, 'NotTokenOwner');
    await market.connect(b).cancel(col, 1); // stale: anyone may clear
    await market.connect(a).cancel(col, 2);
    expect(await market.isLive(col, 2)).to.equal(false);
  });

  it('a token that leaves the seller and comes back needs a new listing (no stale price)', async () => {
    const env = await minted();
    const { col, market, a, b, c } = env;
    await col.connect(a).setApprovalForAll(await market.getAddress(), true);
    await market.connect(a).list(col, 1, E(1));
    await col.connect(a).transferFrom(a.address, c.address, 1);
    await col.connect(c).transferFrom(c.address, a.address, 1);
    expect(await market.isLive(col, 1)).to.equal(false);
    await expect(market.connect(b).buy(col, 1, { value: E(1) })).to.be.revertedWithCustomError(market, 'NotListed');
    await market.connect(a).list(col, 1, E(2));
    await market.connect(b).buy(col, 1, { value: E(2) });
    expect(await col.ownerOf(1)).to.equal(b.address);
  });

  it('a seller that refuses BNB does not block the sale: the amount waits in pending', async () => {
    const env = await minted();
    const { col, market, a, b } = env;
    const holder = await (await ethers.getContractFactory('RejectingSeller')).deploy();
    await col.connect(a).transferFrom(a.address, await holder.getAddress(), 1);
    await holder.approveAndList(await col.getAddress(), await market.getAddress(), 1, E(1));
    await market.connect(b).buy(col, 1, { value: E(1) });
    expect(await col.ownerOf(1)).to.equal(b.address);
    expect(await market.pending(await holder.getAddress())).to.equal(E('0.925'));
  });

  it('fee is owner-only and capped at 5%', async () => {
    const env = await minted();
    await expect(env.market.connect(env.a).setFee(env.a.address, 100)).to.be.revertedWithCustomError(env.market, 'OwnableUnauthorizedAccount');
    await expect(env.market.setFee(env.fee.address, 600)).to.be.revertedWithCustomError(env.market, 'InvalidFee');
  });
});
