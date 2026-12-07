// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {SealCollection} from "./SealCollection.sol";

/// @notice Anyone creates an NFT collection in one transaction. The marketplace only trades collections
/// created here (isCollection).
contract SealCollectionFactory is Ownable {
    uint16 public constant MAX_FEE_BPS = 1_000;

    struct CollectionParams {
        string name;
        string symbol;
        string baseURI;
        uint256 maxSupply;
        uint256 whitelistPrice;
        uint256 publicPrice;
        uint64 whitelistStart;
        uint64 publicStart;
        uint32 maxPerWallet;
        uint16 royaltyBps;
        bytes32 merkleRoot;
        uint16 maxFeeBps; // the creator's limit on the platform fee
    }

    address public feeRecipient;
    uint16 public feeBps;
    uint256 public createFee;

    address[] public collections;
    mapping(address => bool) public isCollection;

    error InvalidFee();
    error WrongPayment();
    error TransferFailed();

    event CollectionCreated(address indexed collection, address indexed creator, string name, string symbol);
    event FeesSet(address recipient, uint16 bps, uint256 createFee);

    constructor(address owner_, address feeRecipient_, uint16 feeBps_, uint256 createFee_) Ownable(owner_) {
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

    function createCollection(CollectionParams calldata p) external payable returns (address collection) {
        if (msg.value != createFee) revert WrongPayment();
        if (feeBps > p.maxFeeBps) revert InvalidFee();
        SealCollection c = new SealCollection(
            SealCollection.Config({
                name: p.name,
                symbol: p.symbol,
                baseURI: p.baseURI,
                creator: msg.sender,
                feeRecipient: feeRecipient,
                maxSupply: p.maxSupply,
                whitelistPrice: p.whitelistPrice,
                publicPrice: p.publicPrice,
                whitelistStart: p.whitelistStart,
                publicStart: p.publicStart,
                maxPerWallet: p.maxPerWallet,
                royaltyBps: p.royaltyBps,
                feeBps: feeBps,
                merkleRoot: p.merkleRoot
            })
        );
        collection = address(c);
        collections.push(collection);
        isCollection[collection] = true;
        if (msg.value > 0) _send(feeRecipient, msg.value);
        emit CollectionCreated(collection, msg.sender, p.name, p.symbol);
    }

    function collectionCount() external view returns (uint256) {
        return collections.length;
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
