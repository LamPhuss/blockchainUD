// Deploy Sealpad: launch factory, collection factory and market.
//   npx hardhat node                                   (local chain, in another terminal)
//   npx hardhat run scripts/deploy.js --network localhost
//   DEPLOYER_KEY=0x... npx hardhat run scripts/deploy.js --network bscTestnet
// Writes deployments/<chainId>.json, read by the server and the web app.
// Fees (env): FEE_RECIPIENT (default: deployer), RAISE_FEE_BPS (200 = 2%), NFT_FEE_BPS (500), MARKET_FEE_BPS (250),
// RAISE_CREATE_FEE / NFT_CREATE_FEE in BNB (default 0).
const fs = require('node:fs');
const path = require('node:path');
const { ethers, network } = require('hardhat');

// PancakeSwap V2 routers. Check against https://developer.pancakeswap.finance before a mainnet deploy.
const ROUTERS = {
  56: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
  97: '0xD99D1c33F9fC3444f8101754aBC46c52416550D1',
};

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error('No deployer account: set DEPLOYER_KEY');
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const feeRecipient = process.env.FEE_RECIPIENT || deployer.address;
  const bps = (k, d) => Number(process.env[k] ?? d);
  const bnb = (k) => ethers.parseEther(process.env[k] || '0');

  let router = ROUTERS[chainId];
  if (!router) {
    const mock = await (await ethers.getContractFactory('MockRouter')).deploy();
    router = await mock.getAddress();
    console.log(`local chain ${chainId}: MockRouter ${router} (no real pool, for testing only)`);
  }

  const launch = await (await ethers.getContractFactory('SealLaunchFactory')).deploy(
    router, deployer.address, feeRecipient, bps('RAISE_FEE_BPS', 200), bnb('RAISE_CREATE_FEE'),
  );
  const nft = await (await ethers.getContractFactory('SealCollectionFactory')).deploy(
    deployer.address, feeRecipient, bps('NFT_FEE_BPS', 500), bnb('NFT_CREATE_FEE'),
  );
  const market = await (await ethers.getContractFactory('SealMarket')).deploy(
    await nft.getAddress(), deployer.address, feeRecipient, bps('MARKET_FEE_BPS', 250),
  );
  await Promise.all([launch, nft, market].map((c) => c.waitForDeployment()));

  const block = await ethers.provider.getBlockNumber();
  const out = {
    chainId, network: network.name, deployedAt: new Date().toISOString(), fromBlock: block,
    owner: deployer.address, feeRecipient, router,
    launchFactory: await launch.getAddress(),
    collectionFactory: await nft.getAddress(),
    market: await market.getAddress(),
  };
  const dir = path.join(__dirname, '..', 'deployments');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${chainId}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
