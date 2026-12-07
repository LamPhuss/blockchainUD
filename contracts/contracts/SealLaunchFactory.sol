// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SealToken} from "./SealToken.sol";
import {SealRaise} from "./SealRaise.sol";

/// @notice Anyone creates a token and its raise in one transaction. The token supply is split three ways:
/// sale (to contributors), liquidity (into the pool at launch) and the creator's own allocation.
contract SealLaunchFactory is Ownable {
    uint16 public constant MAX_FEE_BPS = 1_000;
    /// @dev The creator keeps at most a quarter of the supply, so it cannot dump into the pool and drain it.
    uint16 public constant MAX_CREATOR_BPS = 2_500;

    struct RaiseParams {
        string name;
        string symbol;
        uint256 saleTokens;
        uint256 liquidityTokens;
        uint256 creatorTokens;
        uint64 opensAt;
        uint64 closesAt;
        uint64 launchWindow; // seconds after the close in which the raise must launch, else it refunds
        uint256 softCap;
        uint256 hardCap;
        uint256 publicCap;
        uint16 liquidityBps;
        bytes32 merkleRoot;
        uint16 maxFeeBps; // the creator's limit on the platform fee: protects against a fee change before creation
    }

    address public immutable router;
    address public feeRecipient;
    uint16 public feeBps;
    uint256 public createFee;

    address[] public raises;
    mapping(address => bool) public isRaise;

    error InvalidFee();
    error WrongPayment();
    error InvalidParams();
    error TransferFailed();

    event RaiseCreated(address indexed raise, address indexed token, address indexed creator, string name, string symbol);
    event FeesSet(address recipient, uint16 bps, uint256 createFee);

    constructor(address router_, address owner_, address feeRecipient_, uint16 feeBps_, uint256 createFee_)
        Ownable(owner_)
    {
        if (router_.code.length == 0) revert InvalidParams();
        router = router_;
        _setFees(feeRecipient_, feeBps_, createFee_);
    }

    function setFees(address recipient, uint16 bps, uint256 fee) external onlyOwner {
        _setFees(recipient, bps, fee);
    }

    function _setFees(address recipient, uint16 bps, uint256 fee) private {
        if (recipient == address(0) || bps > MAX_FEE_BPS) revert InvalidFee();
        feeRecipient = recipient;
        feeBps = bps;
        createFee = fee;
        emit FeesSet(recipient, bps, fee);
    }

    function createRaise(RaiseParams calldata p) external payable returns (address raise, address token) {
        if (msg.value != createFee) revert WrongPayment();
        if (feeBps > p.maxFeeBps) revert InvalidFee();
        if (p.launchWindow < 1 hours || p.launchWindow > 7 days) revert InvalidParams();
        uint256 supply = p.saleTokens + p.liquidityTokens + p.creatorTokens;
        if (p.creatorTokens * 10_000 > supply * MAX_CREATOR_BPS) revert InvalidParams();

        SealToken t = new SealToken(p.name, p.symbol, supply, address(this));
        SealRaise r = new SealRaise(
            SealRaise.Config({
                creator: msg.sender,
                token: address(t),
                router: router,
                feeRecipient: feeRecipient,
                opensAt: p.opensAt,
                closesAt: p.closesAt,
                launchDeadline: p.closesAt + p.launchWindow,
                softCap: p.softCap,
                hardCap: p.hardCap,
                publicCap: p.publicCap,
                saleTokens: p.saleTokens,
                liquidityTokens: p.liquidityTokens,
                liquidityBps: p.liquidityBps,
                feeBps: feeBps,
                merkleRoot: p.merkleRoot
            })
        );
        IERC20(address(t)).transfer(address(r), p.saleTokens + p.liquidityTokens);
        if (p.creatorTokens > 0) IERC20(address(t)).transfer(msg.sender, p.creatorTokens);

        raise = address(r);
        token = address(t);
        raises.push(raise);
        isRaise[raise] = true;
        if (msg.value > 0) _send(feeRecipient, msg.value);
        emit RaiseCreated(raise, token, msg.sender, p.name, p.symbol);
    }

    function raiseCount() external view returns (uint256) {
        return raises.length;
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
