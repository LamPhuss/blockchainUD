# Sealpad

Self-serve launchpad on BNB Chain. Anyone connects a BSC wallet and creates a **token raise** or an **NFT
collection**, then picks which wallets are whitelisted to buy. Successful raises launch a PancakeSwap pool with
burned LP; failed ones refund in full. Collections trade on the built-in fixed-price market.

- `contracts/`: Solidity (Hardhat): factories, raise, token, NFT collection, market. `npx hardhat test`.
- `docs/PLAN.md`: design, rules and roadmap (Vietnamese).

Status: contracts and tests done. Server and web app next. Contracts are not audited: do not use on mainnet
with real funds before an audit.
