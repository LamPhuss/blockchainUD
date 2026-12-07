const { expect } = require('chai');
const { ethers } = require('hardhat');
const { time, loadFixture } = require('@nomicfoundation/hardhat-toolbox/network-helpers');
const { StandardMerkleTree } = require('@openzeppelin/merkle-tree');

const E = (n) => ethers.parseEther(String(n));
const HOUR = 3600;

async function deploy() {
  const [owner, fee, creator, a, b, c, d] = await ethers.getSigners();
  const router = await (await ethers.getContractFactory('MockRouter')).deploy();
  const factory = await (await ethers.getContractFactory('SealLaunchFactory')).deploy(
    await router.getAddress(), owner.address, fee.address, 200, E('0.01'),
  );
  return { owner, fee, creator, a, b, c, d, router, factory };
}

/** Whitelist tree: [[address, capWei], ...] in StandardMerkleTree form. */
function whitelist(entries) {
  return StandardMerkleTree.of(entries.map(([addr, cap]) => [addr, cap.toString()]), ['address', 'uint256']);
}
const proofOf = (tree, addr) => {
  for (const [i, v] of tree.entries()) if (v[0].toLowerCase() === addr.toLowerCase()) return { cap: v[1], proof: tree.getProof(i) };
  return null;
};

async function createRaise(env, over = {}) {
  const { factory, creator } = env;
  const now = await time.latest();
  const params = {
    name: 'Seal Test', symbol: 'SEAL',
    saleTokens: E(1_000_000), liquidityTokens: E(500_000), creatorTokens: E(100_000),
    opensAt: now + HOUR, closesAt: now + 25 * HOUR, launchWindow: 2 * 24 * HOUR,
    softCap: E(2), hardCap: E(10), publicCap: 0n, liquidityBps: 7000,
    merkleRoot: ethers.ZeroHash, maxFeeBps: 200,
    ...over,
  };
  const tx = await factory.connect(creator).createRaise(params, { value: E('0.01') });
  const rc = await tx.wait();
  const ev = rc.logs.map((l) => factory.interface.parseLog(l)).find((x) => x?.name === 'RaiseCreated');
  const raise = await ethers.getContractAt('SealRaise', ev.args.raise);
  const token = await ethers.getContractAt('SealToken', ev.args.token);
  return { raise, token, params };
}

describe('SealLaunchFactory', () => {
  it('creates token + raise, splits supply, charges the create fee', async () => {
    const env = await loadFixture(deploy);
    const before = await ethers.provider.getBalance(env.fee.address);
    const { raise, token } = await createRaise(env);
    expect(await token.totalSupply()).to.equal(E(1_600_000));
    expect(await token.balanceOf(await raise.getAddress())).to.equal(E(1_500_000));
    expect(await token.balanceOf(env.creator.address)).to.equal(E(100_000));
    expect(await raise.creator()).to.equal(env.creator.address);
    expect(await raise.feeBps()).to.equal(200);
    expect(await env.factory.isRaise(await raise.getAddress())).to.equal(true);
    expect((await ethers.provider.getBalance(env.fee.address)) - before).to.equal(E('0.01'));
  });

  it('rejects a wrong create fee and bad configs', async () => {
    const env = await loadFixture(deploy);
    const now = await time.latest();
    const base = {
      name: 'X', symbol: 'X', saleTokens: E(1), liquidityTokens: E(1), creatorTokens: 0n,
      opensAt: now + HOUR, closesAt: now + 2 * HOUR, launchWindow: 2 * HOUR,
      softCap: E(1), hardCap: E(2), publicCap: 0n, liquidityBps: 7000, merkleRoot: ethers.ZeroHash, maxFeeBps: 200,
    };
    await expect(env.factory.createRaise(base, { value: 0 })).to.be.revertedWithCustomError(env.factory, 'WrongPayment');
    const raiseArt = await ethers.getContractFactory('SealRaise');
    for (const bad of [{ hardCap: E('0.5') }, { liquidityBps: 4000 }, { closesAt: now + HOUR }, { publicCap: E(3) }, { softCap: E('0.05') }]) {
      await expect(env.factory.createRaise({ ...base, ...bad }, { value: E('0.01') })).to.be.revertedWithCustomError(raiseArt, 'InvalidConfig');
    }
    await expect(env.factory.createRaise({ ...base, launchWindow: 60 }, { value: E('0.01') })).to.be.revertedWithCustomError(env.factory, 'InvalidParams');
    await expect(env.factory.createRaise({ ...base, launchWindow: 8 * 24 * HOUR }, { value: E('0.01') })).to.be.revertedWithCustomError(env.factory, 'InvalidParams');
    // the creator keeps at most 25% of the supply
    await expect(env.factory.createRaise({ ...base, creatorTokens: E(1) }, { value: E('0.01') })).to.be.revertedWithCustomError(env.factory, 'InvalidParams');
    await env.factory.createRaise({ ...base, saleTokens: E(2), liquidityTokens: E(1), creatorTokens: E(1) }, { value: E('0.01') });
    // a fee raised above the creator's limit just before creation is refused
    await env.factory.setFees(env.fee.address, 500, E('0.01'));
    await expect(env.factory.createRaise(base, { value: E('0.01') })).to.be.revertedWithCustomError(env.factory, 'InvalidFee');
  });

  it('fees are owner-only and capped', async () => {
    const env = await loadFixture(deploy);
    await expect(env.factory.connect(env.a).setFees(env.a.address, 100, 0)).to.be.revertedWithCustomError(env.factory, 'OwnableUnauthorizedAccount');
    await expect(env.factory.setFees(env.fee.address, 1001, 0)).to.be.revertedWithCustomError(env.factory, 'InvalidFee');
  });
});

describe('SealRaise', () => {
  it('whitelist: only listed wallets, each up to its own cap; the creator can update the list', async () => {
    const env = await loadFixture(deploy);
    const { raise } = await createRaise(env);
    const tree = whitelist([[env.a.address, E(3)], [env.b.address, E(1)]]);
    await expect(raise.connect(env.a).setRoot(tree.root)).to.be.revertedWithCustomError(raise, 'NotCreator');
    await raise.connect(env.creator).setRoot(tree.root);

    const pa = proofOf(tree, env.a.address);
    await expect(raise.connect(env.a).commit(pa.cap, pa.proof, { value: E(1) })).to.be.revertedWithCustomError(raise, 'NotOpen');
    await time.increase(HOUR);
    await raise.connect(env.a).commit(pa.cap, pa.proof, { value: E(2) });
    await expect(raise.connect(env.a).commit(pa.cap, pa.proof, { value: E(2) })).to.be.revertedWithCustomError(raise, 'CapExceeded');
    await expect(raise.connect(env.c).commit(pa.cap, pa.proof, { value: E(1) })).to.be.revertedWithCustomError(raise, 'InvalidProof');
    await expect(raise.connect(env.a).commit(E(5), pa.proof, { value: E(1) })).to.be.revertedWithCustomError(raise, 'InvalidProof');
    await expect(raise.connect(env.c).commit(0, [], { value: E(1) })).to.be.revertedWithCustomError(raise, 'InvalidProof');

    // c is added later; a keeps what it already committed
    const tree2 = whitelist([[env.a.address, E(3)], [env.c.address, E(2)]]);
    await raise.connect(env.creator).setRoot(tree2.root);
    const pc = proofOf(tree2, env.c.address);
    await raise.connect(env.c).commit(pc.cap, pc.proof, { value: E(2) });
    expect(await raise.committed(env.a.address)).to.equal(E(2));
    expect(await raise.totalCommitted()).to.equal(E(4));
    expect(await raise.contributors()).to.equal(2);
  });

  it('public cap: anyone may commit with an empty proof', async () => {
    const env = await loadFixture(deploy);
    const { raise } = await createRaise(env, { publicCap: E('0.5') });
    await time.increase(HOUR);
    await raise.connect(env.d).commit(0, [], { value: E('0.5') });
    await expect(raise.connect(env.d).commit(0, [], { value: 1n })).to.be.revertedWithCustomError(raise, 'CapExceeded');
  });

  it('success under the hard cap: launch pays LP (burned), creator and fee; claims get all tokens, no refund', async () => {
    const env = await loadFixture(deploy);
    const tree = whitelist([[env.a.address, E(5)], [env.b.address, E(5)]]);
    const { raise, token } = await createRaise(env, { merkleRoot: tree.root });
    await time.increase(HOUR);
    for (const [s, v] of [[env.a, 3], [env.b, 1]]) {
      const p = proofOf(tree, s.address);
      await raise.connect(s).commit(p.cap, p.proof, { value: E(v) });
    }
    await expect(raise.finalize()).to.be.revertedWithCustomError(raise, 'WrongState');
    await expect(raise.launch()).to.be.revertedWithCustomError(raise, 'WrongState');
    await time.increase(24 * HOUR);
    await raise.finalize();
    expect(await raise.successful()).to.equal(true);

    const creatorBefore = await ethers.provider.getBalance(env.creator.address);
    const feeBefore = await ethers.provider.getBalance(env.fee.address);
    await raise.connect(env.d).launch(); // anyone can launch
    expect(await env.router.lastTo()).to.equal(await raise.LP_BURN());
    expect(await env.router.lastBnb()).to.equal(E('2.8')); // 70% of 4
    expect((await ethers.provider.getBalance(env.fee.address)) - feeBefore).to.equal(E('0.08')); // 2%
    expect((await ethers.provider.getBalance(env.creator.address)) - creatorBefore).to.equal(E('1.12'));
    await expect(raise.launch()).to.be.revertedWithCustomError(raise, 'WrongState');

    await raise.connect(env.a).claim();
    await raise.connect(env.b).claim();
    expect(await token.balanceOf(env.a.address)).to.equal(E(750_000));
    expect(await token.balanceOf(env.b.address)).to.equal(E(250_000));
    await expect(raise.connect(env.a).claim()).to.be.revertedWithCustomError(raise, 'NothingToClaim');
    await expect(raise.connect(env.c).claim()).to.be.revertedWithCustomError(raise, 'NothingToClaim');
    await expect(raise.connect(env.a).refund()).to.be.revertedWithCustomError(raise, 'WrongState');
  });

  it('oversubscribed: same share kept from every wallet, overflow refunded, never more than the balance', async () => {
    const env = await loadFixture(deploy);
    const signers = (await ethers.getSigners()).slice(3, 10);
    const amounts = ['3', '4', '2.333333333333333331', '5', '1.1', '0.7', '7']; // 23.13... > hard cap 10
    const tree = whitelist(signers.map((s) => [s.address, E(10)]));
    const { raise, token } = await createRaise(env, { merkleRoot: tree.root });
    await time.increase(HOUR);
    for (const [i, s] of signers.entries()) {
      const p = proofOf(tree, s.address);
      await raise.connect(s).commit(p.cap, p.proof, { value: E(amounts[i]) });
    }
    await time.increase(24 * HOUR);
    await raise.finalize();
    expect(await raise.raised()).to.equal(E(10));
    await raise.launch();
    let tokens = 0n;
    for (const s of signers) {
      await raise.connect(s).claim();
      tokens += await token.balanceOf(s.address);
    }
    expect(tokens <= E(1_000_000)).to.equal(true);
    expect(E(1_000_000) - tokens < 10n).to.equal(true, 'rounding dust only');
    // everyone claimed: whatever BNB is left is rounding dust, never a shortfall
    const left = await ethers.provider.getBalance(await raise.getAddress());
    expect(left < 10n).to.equal(true);
    // the same share kept from each wallet
    const k0 = await raise.allocationOf(signers[0].address);
    const k1 = await raise.allocationOf(signers[1].address);
    expect(k0 * 4n - k1 * 3n < 10n && k1 * 3n - k0 * 4n < 10n).to.equal(true);
  });

  it('under the soft cap: full refunds, the creator recovers the tokens', async () => {
    const env = await loadFixture(deploy);
    const { raise, token } = await createRaise(env, { publicCap: E(1) });
    await time.increase(HOUR);
    await raise.connect(env.a).commit(0, [], { value: E(1) });
    await expect(raise.connect(env.a).refund()).to.be.revertedWithCustomError(raise, 'WrongState');
    await time.increase(24 * HOUR);
    await raise.finalize();
    expect(await raise.successful()).to.equal(false);
    await expect(raise.launch()).to.be.revertedWithCustomError(raise, 'WrongState');
    await expect(raise.connect(env.a).refund()).to.changeEtherBalance(env.a, E(1));
    await expect(raise.connect(env.a).refund()).to.be.revertedWithCustomError(raise, 'NothingToClaim');
    await expect(raise.connect(env.a).recoverTokens()).to.be.revertedWithCustomError(raise, 'NotCreator');
    await raise.connect(env.creator).recoverTokens();
    expect(await token.balanceOf(env.creator.address)).to.equal(E(1_600_000));
  });

  it('funded but never launched: refunds open at the deadline, launch is closed', async () => {
    const env = await loadFixture(deploy);
    const { raise } = await createRaise(env, { publicCap: E(5) });
    await time.increase(HOUR);
    await raise.connect(env.a).commit(0, [], { value: E(3) });
    await time.increase(24 * HOUR);
    await raise.finalize();
    await time.increase(2 * 24 * HOUR);
    await expect(raise.launch()).to.be.revertedWithCustomError(raise, 'WrongState');
    await expect(raise.connect(env.a).refund()).to.changeEtherBalance(env.a, E(3));
  });

  it('a pre-seeded pool blocks the launch (no price manipulation); anyone can abort for immediate refunds', async () => {
    const env = await loadFixture(deploy);
    const { raise, token } = await createRaise(env, { publicCap: E(5) });
    const mf = await ethers.getContractAt('MockFactory', await env.router.factory());
    await mf.createPair(await token.getAddress(), await env.router.WETH());
    const pair = await ethers.getContractAt('MockPair', await mf.getPair(await token.getAddress(), await env.router.WETH()));
    await pair.setReserves(1, 1, 1);
    await time.increase(HOUR);
    await raise.connect(env.a).commit(0, [], { value: E(3) });
    await time.increase(24 * HOUR);
    await raise.finalize();
    await expect(raise.launch()).to.be.revertedWithCustomError(raise, 'PoolNotEmpty');
    expect(await raise.refundable()).to.equal(false);
    await raise.connect(env.d).abort();
    expect(await raise.refundable()).to.equal(true);
    await expect(raise.connect(env.a).refund()).to.changeEtherBalance(env.a, E(3));
    await expect(raise.abort()).to.be.revertedWithCustomError(raise, 'WrongState');
  });

  it('abort is refused while the pool is empty', async () => {
    const env = await loadFixture(deploy);
    const { raise } = await createRaise(env);
    await expect(raise.abort()).to.be.revertedWithCustomError(raise, 'WrongState');
  });

  it('a payout recipient that refuses BNB does not block the launch: its share waits in pending', async () => {
    const env = await loadFixture(deploy);
    const rejecter = await (await ethers.getContractFactory('RejectBNB')).deploy();
    await env.factory.setFees(await rejecter.getAddress(), 200, E('0.01'));
    await expect(createRaise(env, { publicCap: E(5) })).to.be.reverted; // the create fee itself cannot be paid
    await env.factory.setFees(await rejecter.getAddress(), 200, 0);
    const now = await time.latest();
    const p = {
      name: 'R', symbol: 'R', saleTokens: E(1000), liquidityTokens: E(500), creatorTokens: 0n,
      opensAt: now + HOUR, closesAt: now + 2 * HOUR, launchWindow: 2 * HOUR,
      softCap: E(1), hardCap: E(5), publicCap: E(5), liquidityBps: 7000, merkleRoot: ethers.ZeroHash, maxFeeBps: 200,
    };
    const rc = await (await env.factory.connect(env.creator).createRaise(p)).wait();
    const ev = rc.logs.map((l) => env.factory.interface.parseLog(l)).find((x) => x?.name === 'RaiseCreated');
    const raise = await ethers.getContractAt('SealRaise', ev.args.raise);
    await time.increase(HOUR);
    await raise.connect(env.a).commit(0, [], { value: E(2) });
    await time.increase(HOUR);
    await raise.finalize();
    await raise.launch();
    expect(await raise.launched()).to.equal(true);
    expect(await raise.pending(await rejecter.getAddress())).to.equal(E('0.04'));
    await expect(raise.connect(env.a).withdraw()).to.be.revertedWithCustomError(raise, 'NothingToClaim');
  });

  it('the whitelist cannot change after the close', async () => {
    const env = await loadFixture(deploy);
    const { raise } = await createRaise(env);
    await time.increase(25 * HOUR);
    await expect(raise.connect(env.creator).setRoot(ethers.ZeroHash)).to.be.revertedWithCustomError(raise, 'WrongState');
  });
});
