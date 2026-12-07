// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC2981} from "@openzeppelin/contracts/interfaces/IERC2981.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

interface ICollectionRegistry {
    function isCollection(address) external view returns (bool);
}

interface ITransferCount {
    function transferCount(uint256 tokenId) external view returns (uint256);
}

/// @notice Fixed-price resale of Sealpad collections. The NFT stays in the seller's wallet until it sells
/// (the seller approves this contract once). A listing dies on its own if the token changes hands.
/// Each sale pays the ERC-2981 royalty (capped at 10%), the platform fee, and the seller.
contract SealMarket is Ownable, ReentrancyGuard {
    uint256 private constant BPS = 10_000;
    uint256 public constant MAX_ROYALTY_BPS = 1_000;
    uint256 public constant MAX_FEE_BPS = 500;

    struct Listing {
        address seller;
        uint256 price;
        uint256 transfers; // the token's transferCount when listed: any move since then expires the listing
    }

    ICollectionRegistry public immutable registry;
    address public feeRecipient;
    uint16 public feeBps;
    mapping(address => mapping(uint256 => Listing)) public listings;
    /// @notice BNB owed to a royalty receiver, the fee recipient or a seller whose transfer failed.
    mapping(address => uint256) public pending;

    error NotSealCollection();
    error NotTokenOwner();
    error NotApproved();
    error NotListed();
    error WrongPayment();
    error InvalidFee();
    error TransferFailed();
    error NothingToWithdraw();

    event Listed(address indexed collection, uint256 indexed tokenId, address indexed seller, uint256 price);
    event Cancelled(address indexed collection, uint256 indexed tokenId);
    event Sold(
        address indexed collection,
        uint256 indexed tokenId,
        address indexed buyer,
        address seller,
        uint256 price,
        uint256 royalty,
        uint256 fee
    );
    event FeeSet(address recipient, uint16 bps);
    event PaymentDeferred(address indexed to, uint256 amount);

    constructor(address registry_, address owner_, address feeRecipient_, uint16 feeBps_) Ownable(owner_) {
        registry = ICollectionRegistry(registry_);
        _setFee(feeRecipient_, feeBps_);
    }

    function setFee(address recipient, uint16 bps) external onlyOwner {
        _setFee(recipient, bps);
    }

    function _setFee(address recipient, uint16 bps) private {
        if (recipient == address(0) || bps > MAX_FEE_BPS) revert InvalidFee();
        feeRecipient = recipient;
        feeBps = bps;
        emit FeeSet(recipient, bps);
    }

    /// @notice List (or re-price) a token you own. Approve this contract on the collection first.
    function list(address collection, uint256 tokenId, uint256 price) external {
        if (!registry.isCollection(collection)) revert NotSealCollection();
        IERC721 nft = IERC721(collection);
        if (nft.ownerOf(tokenId) != msg.sender) revert NotTokenOwner();
        if (nft.getApproved(tokenId) != address(this) && !nft.isApprovedForAll(msg.sender, address(this))) {
            revert NotApproved();
        }
        if (price == 0) revert WrongPayment();
        listings[collection][tokenId] = Listing(msg.sender, price, ITransferCount(collection).transferCount(tokenId));
        emit Listed(collection, tokenId, msg.sender, price);
    }

    /// @notice The seller cancels; anyone may clear a listing whose seller no longer owns the token.
    function cancel(address collection, uint256 tokenId) external {
        Listing memory l = listings[collection][tokenId];
        if (l.seller == address(0)) revert NotListed();
        if (msg.sender != l.seller && IERC721(collection).ownerOf(tokenId) == l.seller) revert NotTokenOwner();
        delete listings[collection][tokenId];
        emit Cancelled(collection, tokenId);
    }

    /// @notice True when the listing can be bought right now.
    function isLive(address collection, uint256 tokenId) public view returns (bool) {
        Listing memory l = listings[collection][tokenId];
        if (l.seller == address(0)) return false;
        IERC721 nft = IERC721(collection);
        try nft.ownerOf(tokenId) returns (address o) {
            if (o != l.seller) return false;
        } catch {
            return false;
        }
        if (ITransferCount(collection).transferCount(tokenId) != l.transfers) return false;
        return nft.getApproved(tokenId) == address(this) || nft.isApprovedForAll(l.seller, address(this));
    }

    function buy(address collection, uint256 tokenId) external payable nonReentrant {
        Listing memory l = listings[collection][tokenId];
        if (l.seller == address(0)) revert NotListed();
        if (msg.value != l.price) revert WrongPayment();
        if (IERC721(collection).ownerOf(tokenId) != l.seller) revert NotListed();
        // a token that left the seller and came back must be listed again (no stale price)
        if (ITransferCount(collection).transferCount(tokenId) != l.transfers) revert NotListed();
        delete listings[collection][tokenId];

        (address royaltyTo, uint256 royalty) = _royalty(collection, tokenId, l.price);
        uint256 fee = (l.price * feeBps) / BPS;
        uint256 toSeller = l.price - royalty - fee;

        IERC721(collection).safeTransferFrom(l.seller, msg.sender, tokenId);
        // A recipient that refuses BNB must not block sales: its share waits in `pending`.
        if (royalty > 0) _sendOrDefer(royaltyTo, royalty);
        if (fee > 0) _sendOrDefer(feeRecipient, fee);
        _sendOrDefer(l.seller, toSeller);
        emit Sold(collection, tokenId, msg.sender, l.seller, l.price, royalty, fee);
    }

    function _royalty(address collection, uint256 tokenId, uint256 price) private view returns (address, uint256) {
        try IERC165(collection).supportsInterface(type(IERC2981).interfaceId) returns (bool ok) {
            if (!ok) return (address(0), 0);
        } catch {
            return (address(0), 0);
        }
        (address to, uint256 amount) = IERC2981(collection).royaltyInfo(tokenId, price);
        uint256 cap = (price * MAX_ROYALTY_BPS) / BPS;
        if (to == address(0)) return (address(0), 0);
        return (to, amount > cap ? cap : amount);
    }

    /// @notice Collect BNB deferred by a failed payout.
    function withdraw() external nonReentrant {
        uint256 amount = pending[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pending[msg.sender] = 0;
        (bool ok,) = payable(msg.sender).call{value: amount}("");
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
