// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title OkrwConversionPool (independent open-source testnet prototype; not affiliated with Maroo)
/// @notice Issuer-funded pool of NATIVE OKRW (Maroo's gas coin, 18 decimals). OKRW is not an ERC-20 on Maroo:
///         value moves via msg.value / address.balance / call{value:}. Inbound conversions are escrowed until the
///         coordinator releases them into pool liquidity or refunds them to the payer.
contract OkrwConversionPool {
    enum EscrowState { None, Escrowed, Released, Refunded }

    struct OutboundSettlement { bool isSettled; address recipient; uint256 amount; }
    struct InboundEscrow { EscrowState state; address payable payer; uint256 amount; }

    /// @notice Mobile-Web3 App2App Protocol v1 OwnerApproval message; field order matches OWNER_APPROVAL_TYPEHASH.
    struct OwnerApprovalData {
        bytes32 conversionId;
        bytes32 quoteHash;
        bytes32 partnerIdHash; // keccak256(utf8(partnerId)); also the EIP-712 domain salt
        address owner;
        address agent;
        bytes32 agentIdHash;
        uint8 direction; // 0 = outbound (app points -> OKRW), 1 = inbound (OKRW -> app points)
        uint256 amountIn;
        uint256 amountOut;
        address recipient;
        uint256 nonce;
        uint256 deadline; // unix seconds, inclusive
    }

    enum SignatureStatus { Ok, BadLength, BadS, BadV, BadSigner }

    bytes32 public constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract,bytes32 salt)");
    bytes32 public constant DOMAIN_NAME_HASH = keccak256("MobileWeb3App2App");
    bytes32 public constant DOMAIN_VERSION_HASH = keccak256("1");
    bytes32 public constant OWNER_APPROVAL_TYPEHASH = keccak256(
        "OwnerApproval(bytes32 conversionId,bytes32 quoteHash,bytes32 partnerIdHash,address owner,address agent,bytes32 agentIdHash,uint8 direction,uint256 amountIn,uint256 amountOut,address recipient,uint256 nonce,uint256 deadline)"
    );
    /// @dev secp256k1 curve order / 2; larger s values are malleable duplicates and are rejected.
    uint256 private constant SECP256K1N_HALF = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    address public immutable issuer;
    address public coordinator;
    uint256 public maxPerTx;
    bool public paused;
    uint256 public totalEscrowed;

    mapping(bytes32 => OutboundSettlement) public outboundSettlements;
    /// @notice Inbound escrows indexed by `inboundEscrowKey(payer, conversionId)`, not by conversion ID alone.
    mapping(bytes32 => InboundEscrow) public escrows;

    uint256 private _lock = 1;

    /// @notice Owner nonces consumed by settlement or revoked by the owner. Shared across all partners.
    mapping(address => mapping(uint256 => bool)) public usedOwnerNonces;
    mapping(bytes32 => address) public partnerRegistrars;
    mapping(bytes32 => mapping(address => bytes32)) public registeredOwnerAccount;

    error NotIssuer();
    error NotCoordinator();
    error NotPayerOrCoordinator();
    error Paused();
    error ZeroAddress();
    error ZeroAmount();
    error Reentrancy();
    error DuplicateConversion(bytes32 conversionId);
    error ExceedsPerTxCap(uint256 amount, uint256 cap);
    error InsufficientLiquidity(uint256 available, uint256 requested);
    error InvalidEscrowState(bytes32 conversionId, EscrowState state);
    error TransferFailed();
    error ApprovalExpired(uint256 deadline, uint256 currentTime);
    error NonceAlreadyUsed(address owner, uint256 nonce);
    error InvalidDirection(uint8 direction);
    error InvalidSignature();
    error InvalidSignatureLength();
    error InvalidSignatureS();
    error InvalidSignatureV();
    error NotIssuerOrRegistrar();
    error ZeroAccountId();
    error ArrayLengthMismatch();
    error OwnerNotRegistered(bytes32 partnerIdHash, address owner);

    event Funded(address indexed from, uint256 amount);
    event Withdrawn(address indexed issuer, address indexed to, uint256 amount);
    event Settled(bytes32 indexed conversionId, address indexed recipient, uint256 amount);
    event InboundDeposited(bytes32 indexed conversionId, address indexed payer, uint256 amount);
    event InboundReleased(bytes32 indexed conversionId, address indexed payer, uint256 amount);
    event InboundRefunded(bytes32 indexed conversionId, address indexed payer, uint256 amount);
    event CoordinatorUpdated(address indexed coordinator);
    event MaxPerTxUpdated(uint256 cap);
    event PausedSet(bool paused);
    event OwnerApprovalSettled(
        bytes32 indexed conversionId,
        address indexed owner,
        bytes32 indexed partnerIdHash,
        uint256 nonce,
        address recipient,
        uint256 amountOut
    );
    event OwnerNonceRevoked(address indexed owner, uint256 indexed nonce);
    event PartnerRegistrarUpdated(bytes32 indexed partnerIdHash, address indexed registrar);
    event OwnerRegistered(bytes32 indexed partnerIdHash, address indexed owner, bytes32 indexed accountIdHash);
    event OwnerRevoked(bytes32 indexed partnerIdHash, address indexed owner);

    modifier onlyIssuer() { if (msg.sender != issuer) revert NotIssuer(); _; }
    modifier onlyIssuerOrRegistrar(bytes32 partnerIdHash) {
        if (msg.sender != issuer && msg.sender != partnerRegistrars[partnerIdHash]) revert NotIssuerOrRegistrar();
        _;
    }
    modifier onlyCoordinator() { if (msg.sender != coordinator) revert NotCoordinator(); _; }
    modifier whenNotPaused() { if (paused) revert Paused(); _; }
    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address issuer_, address coordinator_, uint256 maxPerTx_) {
        if (issuer_ == address(0) || coordinator_ == address(0)) revert ZeroAddress();
        issuer = issuer_;
        coordinator = coordinator_;
        maxPerTx = maxPerTx_;
    }

    // ---- liquidity ----
    function poolBalance() public view returns (uint256) { return address(this).balance; }
    function availablePoolBalance() public view returns (uint256) { return address(this).balance - totalEscrowed; }

    function fund() external payable onlyIssuer {
        if (msg.value == 0) revert ZeroAmount();
        emit Funded(msg.sender, msg.value);
    }

    /// @notice Plain native transfers are accepted as pool liquidity.
    receive() external payable { emit Funded(msg.sender, msg.value); }

    function withdraw(address payable to, uint256 amount) external nonReentrant onlyIssuer {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 avail = availablePoolBalance();
        if (amount > avail) revert InsufficientLiquidity(avail, amount);
        emit Withdrawn(msg.sender, to, amount);
        _send(to, amount);
    }

    // ---- admin ----
    function setCoordinator(address c) external onlyIssuer {
        if (c == address(0)) revert ZeroAddress();
        coordinator = c; emit CoordinatorUpdated(c);
    }
    function setMaxPerTx(uint256 cap) external onlyIssuer { maxPerTx = cap; emit MaxPerTxUpdated(cap); }
    function setPaused(bool p) external onlyIssuer { paused = p; emit PausedSet(p); }

    // ---- partner owner registry ----
    function setPartnerRegistrar(bytes32 partnerIdHash, address registrar) external onlyIssuer {
        partnerRegistrars[partnerIdHash] = registrar;
        emit PartnerRegistrarUpdated(partnerIdHash, registrar);
    }

    function isRegisteredOwner(bytes32 partnerIdHash, address owner) external view returns (bool) {
        return registeredOwnerAccount[partnerIdHash][owner] != bytes32(0);
    }

    function registerOwner(bytes32 partnerIdHash, address owner, bytes32 accountIdHash)
        external onlyIssuerOrRegistrar(partnerIdHash)
    {
        _registerOwner(partnerIdHash, owner, accountIdHash);
    }

    function registerOwners(bytes32 partnerIdHash, address[] calldata owners, bytes32[] calldata accountIdHashes)
        external onlyIssuerOrRegistrar(partnerIdHash)
    {
        if (owners.length != accountIdHashes.length) revert ArrayLengthMismatch();
        for (uint256 i = 0; i < owners.length; i++) {
            _registerOwner(partnerIdHash, owners[i], accountIdHashes[i]);
        }
    }

    function revokeOwner(bytes32 partnerIdHash, address owner) external onlyIssuerOrRegistrar(partnerIdHash) {
        delete registeredOwnerAccount[partnerIdHash][owner];
        emit OwnerRevoked(partnerIdHash, owner);
    }

    function _registerOwner(bytes32 partnerIdHash, address owner, bytes32 accountIdHash) private {
        if (owner == address(0)) revert ZeroAddress();
        if (accountIdHash == bytes32(0)) revert ZeroAccountId();
        registeredOwnerAccount[partnerIdHash][owner] = accountIdHash;
        emit OwnerRegistered(partnerIdHash, owner, accountIdHash);
    }

    // ---- outbound: pool -> user ----
    function getOutboundStatus(bytes32 conversionId) external view returns (bool isSettled, address recipient, uint256 amount) {
        OutboundSettlement memory s = outboundSettlements[conversionId];
        return (s.isSettled, s.recipient, s.amount);
    }

    // ---- outbound with EIP-712 owner approval (App2App Protocol v1) ----
    /// @notice Computed per call, so it stays correct if the chain id changes after a fork.
    function domainSeparatorForPartner(bytes32 partnerIdHash) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH, DOMAIN_NAME_HASH, DOMAIN_VERSION_HASH, block.chainid, address(this), partnerIdHash
            )
        );
    }

    /// @dev All members are static, so encoding the struct inline equals encoding its 12 fields in order.
    function hashOwnerApproval(OwnerApprovalData calldata approval) public pure returns (bytes32) {
        return keccak256(abi.encode(OWNER_APPROVAL_TYPEHASH, approval));
    }

    function ownerApprovalDigest(OwnerApprovalData calldata approval) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked("\x19\x01", domainSeparatorForPartner(approval.partnerIdHash), hashOwnerApproval(approval))
        );
    }

    /// @notice Checks the signature only: malformed or mismatched signatures return false rather than revert.
    ///         Registration, deadline, nonce, direction, amount and liquidity are enforced at settlement.
    function verifyOwnerApproval(OwnerApprovalData calldata approval, bytes calldata signature) public view returns (bool) {
        return _checkSignature(approval, signature) == SignatureStatus.Ok;
    }

    /// @notice Lets an owner invalidate any unsettled approval carrying `nonce`. Works while paused.
    function revokeNonce(uint256 nonce) external {
        usedOwnerNonces[msg.sender][nonce] = true;
        emit OwnerNonceRevoked(msg.sender, nonce);
    }

    /// @notice The only outbound payment path. Each conversion id and each owner nonce settles at most once.
    /// @dev `approval.agent` is deliberately not compared with msg.sender. The agent only requests a conversion; it has
    ///      no authority to approve or settle one, and only the coordinator may submit a settlement here. Authority comes
    ///      from the EIP-712 signature of `approval.owner`, which covers all 12 OwnerApprovalData fields: the amounts,
    ///      recipient, nonce and deadline as well as `agent` and `agentIdHash`, so none can be changed after signing.
    ///      The signing domain binds the chain id, this contract and, through its salt, the partner.
    ///      `agent` and `agentIdHash` are therefore signed statements, not proof that the agent took part.
    ///      The issuer or the partner's registrar binds the owner to that partner and an `accountIdHash` on-chain.
    ///      The coordinator cannot invent an arbitrary owner EOA and settle without that owner's registration.
    ///      The contract does not verify off-chain point balances or validate `quoteHash` or `amountIn` against
    ///      a partner's records; those checks remain off-chain.
    function settleOutboundWithOwnerApproval(OwnerApprovalData calldata approval, bytes calldata signature)
        external nonReentrant whenNotPaused onlyCoordinator
    {
        if (approval.direction != 0) revert InvalidDirection(approval.direction);
        if (block.timestamp > approval.deadline) revert ApprovalExpired(approval.deadline, block.timestamp);
        if (usedOwnerNonces[approval.owner][approval.nonce]) revert NonceAlreadyUsed(approval.owner, approval.nonce);
        if (approval.owner == address(0) || approval.recipient == address(0)) revert ZeroAddress();
        if (registeredOwnerAccount[approval.partnerIdHash][approval.owner] == bytes32(0)) {
            revert OwnerNotRegistered(approval.partnerIdHash, approval.owner);
        }
        if (approval.amountOut == 0) revert ZeroAmount();
        if (approval.amountOut > maxPerTx) revert ExceedsPerTxCap(approval.amountOut, maxPerTx);
        if (outboundSettlements[approval.conversionId].isSettled) revert DuplicateConversion(approval.conversionId);
        uint256 avail = availablePoolBalance();
        if (approval.amountOut > avail) revert InsufficientLiquidity(avail, approval.amountOut);

        SignatureStatus status = _checkSignature(approval, signature);
        if (status == SignatureStatus.BadLength) revert InvalidSignatureLength();
        if (status == SignatureStatus.BadS) revert InvalidSignatureS();
        if (status == SignatureStatus.BadV) revert InvalidSignatureV();
        if (status != SignatureStatus.Ok) revert InvalidSignature();

        usedOwnerNonces[approval.owner][approval.nonce] = true;
        outboundSettlements[approval.conversionId] = OutboundSettlement(true, approval.recipient, approval.amountOut);
        emit Settled(approval.conversionId, approval.recipient, approval.amountOut);
        emit OwnerApprovalSettled(
            approval.conversionId, approval.owner, approval.partnerIdHash, approval.nonce, approval.recipient, approval.amountOut
        );
        _send(payable(approval.recipient), approval.amountOut);
    }

    function _checkSignature(OwnerApprovalData calldata approval, bytes calldata signature)
        private view returns (SignatureStatus)
    {
        if (approval.owner.code.length > 0) {
            return SignatureChecker.isValidERC1271SignatureNow(approval.owner, ownerApprovalDigest(approval), signature)
                ? SignatureStatus.Ok : SignatureStatus.BadSigner;
        }
        if (signature.length != 65) return SignatureStatus.BadLength;
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        if (uint256(s) > SECP256K1N_HALF) return SignatureStatus.BadS;
        if (v != 27 && v != 28) return SignatureStatus.BadV;
        address signer = ecrecover(ownerApprovalDigest(approval), v, r, s);
        // ecrecover returns address(0) on failure, which must never match a zero owner.
        if (signer == address(0) || signer != approval.owner) return SignatureStatus.BadSigner;
        return SignatureStatus.Ok;
    }

    // ---- inbound: user -> escrow -> pool | refund ----
    /// @notice Computes the storage key for the public `escrows` getter.
    function inboundEscrowKey(address payer, bytes32 conversionId) public pure returns (bytes32) {
        return keccak256(abi.encode(payer, conversionId));
    }

    /// @notice Deposits for the caller, or for a named payer when funded by the coordinator.
    function depositInbound(bytes32 conversionId, address payable payer) external payable nonReentrant whenNotPaused {
        if (payer == address(0)) revert ZeroAddress();
        if (msg.sender != payer && msg.sender != coordinator) revert NotPayerOrCoordinator();
        if (msg.value == 0) revert ZeroAmount();
        if (msg.value > maxPerTx) revert ExceedsPerTxCap(msg.value, maxPerTx);
        bytes32 key = inboundEscrowKey(payer, conversionId);
        if (escrows[key].state != EscrowState.None) revert DuplicateConversion(conversionId);
        escrows[key] = InboundEscrow(EscrowState.Escrowed, payer, msg.value);
        totalEscrowed += msg.value;
        emit InboundDeposited(conversionId, payer, msg.value);
    }

    function releaseInbound(address payer, bytes32 conversionId) external nonReentrant onlyCoordinator {
        InboundEscrow storage e = escrows[inboundEscrowKey(payer, conversionId)];
        if (e.state != EscrowState.Escrowed) revert InvalidEscrowState(conversionId, e.state);
        e.state = EscrowState.Released;
        totalEscrowed -= e.amount;
        emit InboundReleased(conversionId, e.payer, e.amount);
    }

    function refundInbound(address payer, bytes32 conversionId) external nonReentrant onlyCoordinator {
        InboundEscrow storage e = escrows[inboundEscrowKey(payer, conversionId)];
        if (e.state != EscrowState.Escrowed) revert InvalidEscrowState(conversionId, e.state);
        e.state = EscrowState.Refunded;
        uint256 amount = e.amount;
        address payable refundRecipient = e.payer;
        totalEscrowed -= amount;
        emit InboundRefunded(conversionId, refundRecipient, amount);
        _send(refundRecipient, amount);
    }

    function getInboundEscrow(address payer, bytes32 conversionId) external view returns (EscrowState state, address recordedPayer, uint256 amount) {
        InboundEscrow memory e = escrows[inboundEscrowKey(payer, conversionId)];
        return (e.state, e.payer, e.amount);
    }

    function _send(address payable to, uint256 amount) private {
        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
