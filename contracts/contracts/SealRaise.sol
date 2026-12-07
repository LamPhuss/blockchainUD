// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPancakeFactory, IPancakePair, IPancakeRouter} from "./interfaces/IPancake.sol";

/// @notice One token raise in BNB. Wallets on the creator's whitelist commit up to their own cap; an optional
/// public cap lets anyone commit. Commits above the hard cap are accepted and settled pro rata: every wallet gets
/// the same share of its commit, the rest is refunded. A successful raise can be launched by anyone: part of the
/// BNB and the liquidity tokens go into a PancakeSwap pool whose LP tokens are burned, the platform fee and the
/// creator's share are paid out. A failed raise, or one not launched before the deadline, refunds everyone in full.
/// @dev Whitelist leaves follow OpenZeppelin StandardMerkleTree: keccak256(bytes.concat(keccak256(abi.encode(
/// address account, uint256 capWei)))). No proxy, no admin withdrawal, no parameter changes after creation.
contract SealRaise is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant LP_BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 private constant BPS = 10_000;
    /// @dev Below this the pool would be too small to create (PancakeSwap minimum liquidity) or meaningless.
    uint256 public constant MIN_SOFT_CAP = 0.1 ether;

    struct Config {
        address creator;
        address token;
        address router;
        address feeRecipient;
        uint64 opensAt;
        uint64 closesAt;
        uint64 launchDeadline;
        uint256 softCap;
        uint256 hardCap;
        uint256 publicCap; // 0 = whitelist only
        uint256 saleTokens; // shared by contributors
        uint256 liquidityTokens; // paired with BNB in the pool
        uint16 liquidityBps; // share of the raised BNB that goes into the pool
        uint16 feeBps; // platform fee on the raised BNB
        bytes32 merkleRoot; // may be zero and set later by the creator
    }

    address public immutable creator;
    IERC20 public immutable token;
    IPancakeRouter public immutable router;
    address public immutable feeRecipient;
    uint64 public immutable opensAt;
    uint64 public immutable closesAt;
    uint64 public immutable launchDeadline;
    uint256 public immutable softCap;
    uint256 public immutable hardCap;
    uint256 public immutable publicCap;
    uint256 public immutable saleTokens;
    uint256 public immutable liquidityTokens;
    uint16 public immutable liquidityBps;
    uint16 public immutable feeBps;

    bytes32 public merkleRoot;
    mapping(address => uint256) public committed;
    mapping(address => bool) public settled;
    uint256 public totalCommitted;
    uint256 public contributors;
    bool public finalized;
    bool public successful;
    bool public launched;
    bool public aborted;
    address public pair;
    /// @notice BNB owed to a payout recipient whose transfer failed at launch (fee or creator). Pull with withdraw().
    mapping(address => uint256) public pending;

    error InvalidConfig();
    error NotCreator();
    error NotOpen();
    error InvalidProof();
    error CapExceeded();
    error WrongState();
    error NothingToClaim();
    error TransferFailed();
    error PoolNotEmpty();

    event RootSet(bytes32 indexed root);
    event Committed(address indexed account, uint256 amount, uint256 total);
    event Finalized(bool successful, uint256 totalCommitted, uint256 raised);
    event Launched(address indexed pair, uint256 liquidityBnb, uint256 creatorBnb, uint256 feeBnb, uint256 lpTokens);
    event Claimed(address indexed account, uint256 tokens, uint256 refundWei);
    event Refunded(address indexed account, uint256 amount);
    event Aborted(address indexed pair);
    event PaymentDeferred(address indexed to, uint256 amount);

    constructor(Config memory c) {
        if (
            c.creator == address(0) || c.token.code.length == 0 || c.router.code.length == 0
                || c.feeRecipient == address(0) || c.opensAt < block.timestamp || c.closesAt <= c.opensAt
                || c.launchDeadline <= c.closesAt || c.softCap < MIN_SOFT_CAP || c.hardCap < c.softCap
                || c.hardCap > type(uint128).max || c.publicCap > c.hardCap || c.saleTokens == 0
                || c.liquidityTokens == 0 || c.liquidityBps < 5_000 || c.feeBps > 1_000
                || uint256(c.liquidityBps) + c.feeBps > BPS
        ) revert InvalidConfig();
        creator = c.creator;
        token = IERC20(c.token);
        router = IPancakeRouter(c.router);
        feeRecipient = c.feeRecipient;
        opensAt = c.opensAt;
        closesAt = c.closesAt;
        launchDeadline = c.launchDeadline;
        softCap = c.softCap;
        hardCap = c.hardCap;
        publicCap = c.publicCap;
        saleTokens = c.saleTokens;
        liquidityTokens = c.liquidityTokens;
        liquidityBps = c.liquidityBps;
        feeBps = c.feeBps;
        if (c.merkleRoot != bytes32(0)) {
            merkleRoot = c.merkleRoot;
            emit RootSet(c.merkleRoot);
        }
    }

    // ---------------------------------------------------------------- whitelist

    /// @notice The creator may publish or replace the whitelist until the raise closes. Commits already made stay.
    function setRoot(bytes32 root) external {
        if (msg.sender != creator) revert NotCreator();
        if (block.timestamp >= closesAt) revert WrongState();
        merkleRoot = root;
        emit RootSet(root);
    }

    /// @notice Cap a wallet may commit in total: its whitelist cap if the proof checks, else the public cap.
    function capOf(address account, uint256 capWei, bytes32[] calldata proof) public view returns (uint256) {
        if (proof.length > 0 || capWei > 0) {
            if (merkleRoot == bytes32(0)) return 0;
            bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(account, capWei))));
            if (!MerkleProof.verifyCalldata(proof, merkleRoot, leaf)) return 0;
            return Math.max(capWei, publicCap);
        }
        return publicCap;
    }

    // ---------------------------------------------------------------- commit

    /// @param capWei the wallet's whitelist cap (0 with an empty proof to commit under the public cap)
    function commit(uint256 capWei, bytes32[] calldata proof) external payable nonReentrant {
        if (block.timestamp < opensAt || block.timestamp >= closesAt || aborted) revert NotOpen();
        uint256 cap = capOf(msg.sender, capWei, proof);
        if (cap == 0) revert InvalidProof();
        uint256 next = committed[msg.sender] + msg.value;
        if (msg.value == 0 || next > cap || totalCommitted + msg.value > type(uint128).max) revert CapExceeded();
        if (committed[msg.sender] == 0) contributors += 1;
        committed[msg.sender] = next;
        totalCommitted += msg.value;
        emit Committed(msg.sender, msg.value, next);
    }

    // ---------------------------------------------------------------- settle

    /// @notice BNB the raise keeps: everything up to the hard cap.
    function raised() public view returns (uint256) {
        return Math.min(totalCommitted, hardCap);
    }

    /// @notice Overflow refund for a wallet: the same share of every commit, rounded down so the refunds can
    /// never add up to more than the BNB left after launch (totalCommitted - hardCap).
    function refundOf(address account) public view returns (uint256) {
        if (totalCommitted <= hardCap) return 0;
        return Math.mulDiv(committed[account], totalCommitted - hardCap, totalCommitted);
    }

    /// @notice Part of a wallet's commit that the raise keeps.
    function allocationOf(address account) public view returns (uint256) {
        return committed[account] - refundOf(account);
    }

    /// @notice Tokens a wallet receives: its share of all commits, rounded down so they never exceed saleTokens.
    function tokensOf(address account) public view returns (uint256) {
        if (totalCommitted == 0) return 0;
        return Math.mulDiv(committed[account], saleTokens, totalCommitted);
    }

    /// @notice Anyone, after the close: decides success against the soft cap.
    function finalize() external {
        if (block.timestamp < closesAt || finalized) revert WrongState();
        finalized = true;
        successful = totalCommitted >= softCap;
        emit Finalized(successful, totalCommitted, successful ? raised() : 0);
    }

    /// @notice Anyone, after a successful finalize and before the deadline: creates the pool and pays out.
    function launch() external nonReentrant {
        if (!finalized || !successful || launched || block.timestamp >= launchDeadline) revert WrongState();
        if (token.balanceOf(address(this)) < saleTokens + liquidityTokens) revert WrongState();
        // A pre-seeded pool would set its own price and swallow part of the raise.
        if (poolSeeded()) revert PoolNotEmpty();
        address weth = router.WETH();
        launched = true;
        uint256 total = raised();
        uint256 lpBnb = Math.mulDiv(total, liquidityBps, BPS);
        uint256 feeBnb = Math.mulDiv(total, feeBps, BPS);
        uint256 creatorBnb = total - lpBnb - feeBnb;

        token.forceApprove(address(router), liquidityTokens);
        (uint256 usedTokens, uint256 usedBnb, uint256 lp) = router.addLiquidityETH{value: lpBnb}(
            address(token), liquidityTokens, liquidityTokens, lpBnb, LP_BURN, block.timestamp
        );
        if (usedTokens != liquidityTokens || usedBnb != lpBnb || lp == 0) revert WrongState();
        token.forceApprove(address(router), 0);
        pair = IPancakeFactory(router.factory()).getPair(address(token), weth);

        // A recipient that refuses BNB must not block the launch for everyone: its share waits in `pending`.
        if (feeBnb > 0) _sendOrDefer(feeRecipient, feeBnb);
        if (creatorBnb > 0) _sendOrDefer(creator, creatorBnb);
        emit Launched(pair, lpBnb, creatorBnb, feeBnb, lp);
    }

    /// @notice True when a pool for the token already holds liquidity (only a token holder can do that before
    /// launch, which means the creator or someone the creator gave tokens to).
    function poolSeeded() public view returns (bool) {
        address existing = IPancakeFactory(router.factory()).getPair(address(token), router.WETH());
        if (existing == address(0)) return false;
        (uint112 r0, uint112 r1,) = IPancakePair(existing).getReserves();
        return r0 != 0 || r1 != 0 || IPancakePair(existing).totalSupply() != 0;
    }

    /// @notice Anyone, when a seeded pool makes the launch impossible: refunds open at once instead of waiting
    /// for the deadline.
    function abort() external {
        if (launched || aborted || !poolSeeded()) revert WrongState();
        aborted = true;
        emit Aborted(IPancakeFactory(router.factory()).getPair(address(token), router.WETH()));
    }

    /// @notice Collect BNB deferred at launch.
    function withdraw() external nonReentrant {
        uint256 amount = pending[msg.sender];
        if (amount == 0) revert NothingToClaim();
        pending[msg.sender] = 0;
        _send(msg.sender, amount);
    }

    /// @notice After launch: tokens for the kept part of the commit, plus the refund of the overflow.
    function claim() external nonReentrant {
        if (!launched) revert WrongState();
        uint256 c = committed[msg.sender];
        if (c == 0 || settled[msg.sender]) revert NothingToClaim();
        settled[msg.sender] = true;
        uint256 tokens = tokensOf(msg.sender);
        uint256 refundWei = refundOf(msg.sender);
        if (tokens > 0) token.safeTransfer(msg.sender, tokens);
        if (refundWei > 0) _send(msg.sender, refundWei);
        emit Claimed(msg.sender, tokens, refundWei);
    }

    /// @notice True when contributors can take their whole commit back.
    function refundable() public view returns (bool) {
        if (launched) return false;
        return aborted || (finalized && !successful) || block.timestamp >= launchDeadline;
    }

    function refund() external nonReentrant {
        if (!refundable()) revert WrongState();
        uint256 c = committed[msg.sender];
        if (c == 0 || settled[msg.sender]) revert NothingToClaim();
        settled[msg.sender] = true;
        _send(msg.sender, c);
        emit Refunded(msg.sender, c);
    }

    /// @notice The creator takes the unsold tokens back when the raise did not launch.
    function recoverTokens() external nonReentrant {
        if (msg.sender != creator) revert NotCreator();
        if (!refundable()) revert WrongState();
        token.safeTransfer(creator, token.balanceOf(address(this)));
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _sendOrDefer(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) {
            pending[to] += amount;
            emit PaymentDeferred(to, amount);
        }
    }
}
