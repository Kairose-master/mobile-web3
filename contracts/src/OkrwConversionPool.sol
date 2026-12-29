// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

/// @title OkrwConversionPool (independent open-source testnet prototype; not affiliated with Maroo)
/// @notice Issuer-funded pool of NATIVE OKRW (Maroo's gas coin, 18 decimals). OKRW is not an ERC-20 on Maroo:
///         value moves via msg.value / address.balance / call{value:}. Inbound conversions are escrowed until the
///         coordinator releases them into pool liquidity or refunds them to the payer.
contract OkrwConversionPool {
    enum EscrowState { None, Escrowed, Released, Refunded }

    struct OutboundSettlement { bool isSettled; address recipient; uint256 amount; }
    struct InboundEscrow { EscrowState state; address payable payer; uint256 amount; }

    address public immutable issuer;
    address public coordinator;
    uint256 public maxPerTx;
    bool public paused;
    uint256 public totalEscrowed;

    mapping(bytes32 => OutboundSettlement) public outboundSettlements;
    mapping(bytes32 => InboundEscrow) public escrows;

    uint256 private _lock = 1;

    error NotIssuer();
    error NotCoordinator();
    error Paused();
    error ZeroAddress();
    error ZeroAmount();
    error Reentrancy();
    error DuplicateConversion(bytes32 conversionId);
    error ExceedsPerTxCap(uint256 amount, uint256 cap);
    error InsufficientLiquidity(uint256 available, uint256 requested);
    error InvalidEscrowState(bytes32 conversionId, EscrowState state);
    error TransferFailed();

    event Funded(address indexed from, uint256 amount);
    event Withdrawn(address indexed issuer, address indexed to, uint256 amount);
    event Settled(bytes32 indexed conversionId, address indexed recipient, uint256 amount);
    event InboundDeposited(bytes32 indexed conversionId, address indexed payer, uint256 amount);
    event InboundReleased(bytes32 indexed conversionId, address indexed payer, uint256 amount);
    event InboundRefunded(bytes32 indexed conversionId, address indexed payer, uint256 amount);
    event CoordinatorUpdated(address indexed coordinator);
    event MaxPerTxUpdated(uint256 cap);
    event PausedSet(bool paused);

    modifier onlyIssuer() { if (msg.sender != issuer) revert NotIssuer(); _; }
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

    // ---- outbound: pool -> user ----
    function settle(bytes32 conversionId, address payable recipient, uint256 amount)
        external nonReentrant onlyCoordinator whenNotPaused
    {
        if (recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (amount > maxPerTx) revert ExceedsPerTxCap(amount, maxPerTx);
        if (outboundSettlements[conversionId].isSettled) revert DuplicateConversion(conversionId);
        uint256 avail = availablePoolBalance();
        if (amount > avail) revert InsufficientLiquidity(avail, amount);
        outboundSettlements[conversionId] = OutboundSettlement(true, recipient, amount);
        emit Settled(conversionId, recipient, amount);
        _send(recipient, amount);
    }

    function getOutboundStatus(bytes32 conversionId) external view returns (bool isSettled, address recipient, uint256 amount) {
        OutboundSettlement memory s = outboundSettlements[conversionId];
        return (s.isSettled, s.recipient, s.amount);
    }

    // ---- inbound: user -> escrow -> pool | refund ----
    function depositInbound(bytes32 conversionId, address payable payer) external payable nonReentrant whenNotPaused {
        if (payer == address(0)) revert ZeroAddress();
        if (msg.value == 0) revert ZeroAmount();
        if (msg.value > maxPerTx) revert ExceedsPerTxCap(msg.value, maxPerTx);
        if (escrows[conversionId].state != EscrowState.None) revert DuplicateConversion(conversionId);
        escrows[conversionId] = InboundEscrow(EscrowState.Escrowed, payer, msg.value);
        totalEscrowed += msg.value;
        emit InboundDeposited(conversionId, payer, msg.value);
    }

    function releaseInbound(bytes32 conversionId) external nonReentrant onlyCoordinator {
        InboundEscrow storage e = escrows[conversionId];
        if (e.state != EscrowState.Escrowed) revert InvalidEscrowState(conversionId, e.state);
        e.state = EscrowState.Released;
        totalEscrowed -= e.amount;
        emit InboundReleased(conversionId, e.payer, e.amount);
    }

    function refundInbound(bytes32 conversionId) external nonReentrant onlyCoordinator {
        InboundEscrow storage e = escrows[conversionId];
        if (e.state != EscrowState.Escrowed) revert InvalidEscrowState(conversionId, e.state);
        e.state = EscrowState.Refunded;
        uint256 amount = e.amount;
        address payable payer = e.payer;
        totalEscrowed -= amount;
        emit InboundRefunded(conversionId, payer, amount);
        _send(payer, amount);
    }

    function getInboundEscrow(bytes32 conversionId) external view returns (EscrowState state, address payer, uint256 amount) {
        InboundEscrow memory e = escrows[conversionId];
        return (e.state, e.payer, e.amount);
    }

    function _send(address payable to, uint256 amount) private {
        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
