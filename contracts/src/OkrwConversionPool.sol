// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address a) external view returns (uint256);
}

/// @title OkrwConversionPool (independent open-source testnet prototype; not affiliated with Maroo)
/// @notice Issuer-funded OKRW pool. The OKRW token address is supplied at deploy time (never hardcoded),
///         because Maroo testnet resets change chain IDs and precompile addresses.
contract OkrwConversionPool {
    IERC20Minimal public immutable okrw;
    address public immutable issuer;
    address public coordinator;
    uint256 public maxPerTx;
    bool public paused;
    mapping(bytes32 => bool) public settled;

    error NotIssuer();
    error NotCoordinator();
    error Paused();
    error ZeroAddress();
    error ZeroAmount();
    error DuplicateConversion(bytes32 conversionId);
    error ExceedsPerTxCap(uint256 amount, uint256 cap);
    error InsufficientLiquidity(uint256 available, uint256 requested);
    error TransferFailed();

    event Funded(address indexed issuer, uint256 amount);
    event Withdrawn(address indexed issuer, address indexed to, uint256 amount);
    event Settled(bytes32 indexed conversionId, address indexed recipient, uint256 amount);
    event CoordinatorUpdated(address indexed coordinator);
    event MaxPerTxUpdated(uint256 cap);
    event PausedSet(bool paused);

    modifier onlyIssuer() { if (msg.sender != issuer) revert NotIssuer(); _; }

    constructor(address okrwToken, address issuer_, address coordinator_, uint256 maxPerTx_) {
        if (okrwToken == address(0) || issuer_ == address(0) || coordinator_ == address(0)) revert ZeroAddress();
        okrw = IERC20Minimal(okrwToken);
        issuer = issuer_;
        coordinator = coordinator_;
        maxPerTx = maxPerTx_;
    }

    function poolBalance() public view returns (uint256) { return okrw.balanceOf(address(this)); }

    function fund(uint256 amount) external onlyIssuer {
        if (amount == 0) revert ZeroAmount();
        if (!okrw.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        emit Funded(msg.sender, amount);
    }

    function withdraw(address to, uint256 amount) external onlyIssuer {
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = poolBalance();
        if (amount > bal) revert InsufficientLiquidity(bal, amount);
        if (!okrw.transfer(to, amount)) revert TransferFailed();
        emit Withdrawn(msg.sender, to, amount);
    }

    function setCoordinator(address c) external onlyIssuer {
        if (c == address(0)) revert ZeroAddress();
        coordinator = c; emit CoordinatorUpdated(c);
    }
    function setMaxPerTx(uint256 cap) external onlyIssuer { maxPerTx = cap; emit MaxPerTxUpdated(cap); }
    function setPaused(bool p) external onlyIssuer { paused = p; emit PausedSet(p); }

    function settle(bytes32 conversionId, address recipient, uint256 amount) external {
        if (msg.sender != coordinator) revert NotCoordinator();
        if (paused) revert Paused();
        if (recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (settled[conversionId]) revert DuplicateConversion(conversionId);
        if (amount > maxPerTx) revert ExceedsPerTxCap(amount, maxPerTx);
        uint256 bal = poolBalance();
        if (amount > bal) revert InsufficientLiquidity(bal, amount);
        settled[conversionId] = true;
        if (!okrw.transfer(recipient, amount)) revert TransferFailed();
        emit Settled(conversionId, recipient, amount);
    }
}
