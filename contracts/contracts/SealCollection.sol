// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC2981} from "@openzeppelin/contracts/token/common/ERC2981.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @notice An NFT collection created on Sealpad. Two mint phases: whitelist (each wallet up to its allowance,
/// at the whitelist price) then public (optional, up to maxPerWallet). Token ids run 1..maxSupply.
/// Mint proceeds stay in the contract; the owner withdraws them, the platform fee is set aside at each mint.
/// @dev Whitelist leaves follow OpenZeppelin StandardMerkleTree: keccak256(bytes.concat(keccak256(abi.encode(
/// address account, uint256 allowance)))).
contract SealCollection is ERC721, ERC2981, Ownable, ReentrancyGuard {
    using Strings for uint256;

    uint256 private constant BPS = 10_000;
    uint256 public constant MAX_PER_TX = 50;

    struct Config {
        string name;
        string symbol;
        string baseURI; // token URI = baseURI + tokenId (a single-file collection may end without a slash)
        address creator;
        address feeRecipient;
        uint256 maxSupply;
        uint256 whitelistPrice;
        uint256 publicPrice;
        uint64 whitelistStart;
        uint64 publicStart; // 0 = no public mint
        uint32 maxPerWallet; // public phase, 0 = no limit
        uint16 royaltyBps; // ERC-2981, paid to the creator on sales that honour it
        uint16 feeBps; // platform share of mint proceeds
        bytes32 merkleRoot;
    }

    address public immutable feeRecipient;
    uint256 public immutable maxSupply;
    uint16 public immutable feeBps;
    uint256 public whitelistPrice;
    uint256 public publicPrice;
    uint64 public whitelistStart;
    uint64 public publicStart;
    uint32 public maxPerWallet;
    bytes32 public merkleRoot;
    string private _base;
    bool public metadataFrozen;

    uint256 public totalSupply;
    uint256 public feeOwed;
    mapping(address => uint256) public whitelistMinted;
    mapping(address => uint256) public publicMinted;
    /// @notice Times each token changed hands (mint included). The market uses it to expire old listings.
    mapping(uint256 => uint256) public transferCount;

    error InvalidConfig();
    error NotOpen();
    error InvalidProof();
    error OverLimit();
    error SoldOut();
    error WrongPayment();
    error Frozen();
    error TransferFailed();
    error CannotRenounce();
    error NothingToWithdraw();

    event RootSet(bytes32 indexed root);
    event PhasesSet(uint64 whitelistStart, uint64 publicStart, uint256 whitelistPrice, uint256 publicPrice, uint32 maxPerWallet);
    event BaseURISet(string baseURI);
    event MetadataFrozen();
    event Minted(address indexed to, uint256 firstId, uint256 quantity, bool whitelist, uint256 paid);
    event Withdrawn(address indexed to, uint256 creatorWei, uint256 feeWei);

    constructor(Config memory c) ERC721(c.name, c.symbol) Ownable(c.creator) {
        if (
            c.creator == address(0) || c.feeRecipient == address(0) || c.maxSupply == 0 || c.maxSupply > 1_000_000
                || c.royaltyBps > 1_000 || c.feeBps > 1_000 || bytes(c.name).length == 0 || bytes(c.symbol).length == 0
        ) revert InvalidConfig();
        feeRecipient = c.feeRecipient;
        maxSupply = c.maxSupply;
        feeBps = c.feeBps;
        _setPhases(c.whitelistStart, c.publicStart, c.whitelistPrice, c.publicPrice, c.maxPerWallet);
        _base = c.baseURI;
        if (c.royaltyBps > 0) _setDefaultRoyalty(c.creator, c.royaltyBps);
        if (c.merkleRoot != bytes32(0)) {
            merkleRoot = c.merkleRoot;
            emit RootSet(c.merkleRoot);
        }
    }

    // ---------------------------------------------------------------- owner settings

    function setRoot(bytes32 root) external onlyOwner {
        merkleRoot = root;
        emit RootSet(root);
    }

    function setPhases(uint64 wlStart, uint64 pubStart, uint256 wlPrice, uint256 pubPrice, uint32 perWallet)
        external
        onlyOwner
    {
        _setPhases(wlStart, pubStart, wlPrice, pubPrice, perWallet);
    }

    function setBaseURI(string calldata uri) external onlyOwner {
        if (metadataFrozen) revert Frozen();
        _base = uri;
        emit BaseURISet(uri);
    }

    /// @notice One way: after this the metadata location can never change.
    function freezeMetadata() external onlyOwner {
        metadataFrozen = true;
        emit MetadataFrozen();
    }

    function _setPhases(uint64 wlStart, uint64 pubStart, uint256 wlPrice, uint256 pubPrice, uint32 perWallet) private {
        if (pubStart != 0 && wlStart != 0 && pubStart < wlStart) revert InvalidConfig();
        whitelistStart = wlStart;
        publicStart = pubStart;
        whitelistPrice = wlPrice;
        publicPrice = pubPrice;
        maxPerWallet = perWallet;
        emit PhasesSet(wlStart, pubStart, wlPrice, pubPrice, perWallet);
    }

    // ---------------------------------------------------------------- mint

    function mintWhitelist(uint256 quantity, uint256 allowance, bytes32[] calldata proof) external payable nonReentrant {
        if (whitelistStart == 0 || block.timestamp < whitelistStart || merkleRoot == bytes32(0)) revert NotOpen();
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender, allowance))));
        if (!MerkleProof.verifyCalldata(proof, merkleRoot, leaf)) revert InvalidProof();
        if (quantity == 0 || whitelistMinted[msg.sender] + quantity > allowance) revert OverLimit();
        whitelistMinted[msg.sender] += quantity;
        _mintPaid(msg.sender, quantity, whitelistPrice, true);
    }

    function mintPublic(uint256 quantity) external payable nonReentrant {
        if (publicStart == 0 || block.timestamp < publicStart) revert NotOpen();
        if (quantity == 0 || (maxPerWallet != 0 && publicMinted[msg.sender] + quantity > maxPerWallet)) revert OverLimit();
        publicMinted[msg.sender] += quantity;
        _mintPaid(msg.sender, quantity, publicPrice, false);
    }

    function _mintPaid(address to, uint256 quantity, uint256 price, bool wl) private {
        if (quantity > MAX_PER_TX) revert OverLimit();
        if (totalSupply + quantity > maxSupply) revert SoldOut();
        if (msg.value != price * quantity) revert WrongPayment();
        uint256 first = totalSupply + 1;
        totalSupply += quantity;
        feeOwed += (msg.value * feeBps) / BPS;
        for (uint256 i; i < quantity; ++i) _safeMint(to, first + i);
        emit Minted(to, first, quantity, wl, msg.value);
    }

    // ---------------------------------------------------------------- proceeds

    /// @notice Pays the creator's proceeds (everything but the platform fee) to the owner. Anyone may call.
    /// The fee is paid separately, so neither side can block the other.
    function withdraw() external nonReentrant {
        uint256 rest = address(this).balance - feeOwed;
        if (rest == 0) revert NothingToWithdraw();
        _send(owner(), rest);
        emit Withdrawn(owner(), rest, 0);
    }

    /// @notice Pays the platform fee to its recipient. Anyone may call.
    function withdrawFee() external nonReentrant {
        uint256 fee = feeOwed;
        if (fee == 0) revert NothingToWithdraw();
        feeOwed = 0;
        _send(feeRecipient, fee);
        emit Withdrawn(feeRecipient, 0, fee);
    }

    /// @dev Without an owner the proceeds would be sent to address(0) and burned.
    function renounceOwnership() public pure override {
        revert CannotRenounce();
    }

    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        unchecked {
            transferCount[tokenId] += 1;
        }
        return super._update(to, tokenId, auth);
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---------------------------------------------------------------- metadata

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        string memory b = _base;
        if (bytes(b).length == 0) return "";
        // a base ending in "/" is a folder of files, anything else is one shared file
        return bytes(b)[bytes(b).length - 1] == "/" ? string.concat(b, tokenId.toString()) : b;
    }

    function supportsInterface(bytes4 id) public view override(ERC721, ERC2981) returns (bool) {
        return super.supportsInterface(id);
    }
}
