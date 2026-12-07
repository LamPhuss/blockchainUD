// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev Test-only stand-ins for PancakeSwap V2: enough to create a pair and record what was added.
contract MockWETH {
    function balanceOf(address) external pure returns (uint256) {
        return 0;
    }
}

contract MockPair {
    uint112 public reserve0;
    uint112 public reserve1;
    uint256 public totalSupply;

    function setReserves(uint112 r0, uint112 r1, uint256 supply) external {
        reserve0 = r0;
        reserve1 = r1;
        totalSupply = supply;
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (reserve0, reserve1, 0);
    }

    receive() external payable {}
}

contract MockFactory {
    mapping(address => mapping(address => address)) public pairs;

    function getPair(address a, address b) external view returns (address) {
        return pairs[a][b];
    }

    function createPair(address a, address b) public returns (address p) {
        p = address(new MockPair());
        pairs[a][b] = p;
        pairs[b][a] = p;
    }
}

contract MockRouter {
    MockFactory public immutable mockFactory;
    address public immutable weth;
    address public lastTo;
    uint256 public lastTokens;
    uint256 public lastBnb;

    constructor() {
        mockFactory = new MockFactory();
        weth = address(new MockWETH());
    }

    function factory() external view returns (address) {
        return address(mockFactory);
    }

    function WETH() external view returns (address) {
        return weth;
    }

    function addLiquidityETH(address token, uint256 desired, uint256, uint256, address to, uint256)
        external
        payable
        returns (uint256, uint256, uint256)
    {
        address pair = mockFactory.getPair(token, weth);
        if (pair == address(0)) pair = mockFactory.createPair(token, weth);
        IERC20(token).transferFrom(msg.sender, pair, desired);
        (bool ok,) = payable(pair).call{value: msg.value}("");
        require(ok, "bnb");
        MockPair(payable(pair)).setReserves(uint112(desired), uint112(msg.value), 1000);
        lastTo = to;
        lastTokens = desired;
        lastBnb = msg.value;
        return (desired, msg.value, 1000);
    }
}

/// @dev A contract that cannot receive BNB, to test failure paths.
contract RejectBNB {
    receive() external payable {
        revert("no");
    }
}

interface IListMarket {
    function list(address collection, uint256 tokenId, uint256 price) external;
}

interface IApproveAll {
    function setApprovalForAll(address op, bool ok) external;
}

/// @dev A seller contract that holds an NFT, lists it, and refuses BNB (tests deferred payouts).
contract RejectingSeller {
    function approveAndList(address collection, address market, uint256 tokenId, uint256 price) external {
        IApproveAll(collection).setApprovalForAll(market, true);
        IListMarket(market).list(collection, tokenId, price);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    receive() external payable {
        revert("no");
    }
}
