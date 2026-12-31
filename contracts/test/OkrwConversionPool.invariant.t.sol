// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

import {OkrwConversionPool} from "../src/OkrwConversionPool.sol";
import {Mock1271Wallet} from "./Mock1271Wallet.sol";
import {Vm} from "./OkrwConversionPool.t.sol";

contract Handler {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 constant OWNER_PK = 0xA11CE;
    uint256 constant CAP = 1000 ether;
    bytes32 constant PARTNER = keccak256("invariant-partner");
    address constant ISSUER = address(0x1001);
    address constant COORD = address(0x1002);
    address payable constant PAYER = payable(address(0x1003));
    address payable constant OTHER_PAYER = payable(address(0x1005));
    address payable constant RECIPIENT = payable(address(0x1004));

    struct ActiveEscrow { bytes32 id; address payer; uint256 amount; }
    struct Settlement { bytes32 id; address owner; uint256 nonce; }

    OkrwConversionPool public immutable pool;
    Mock1271Wallet private immutable wallet;
    address private immutable eoa;
    uint256 private depositCount;
    ActiveEscrow[] private activeEscrows;
    Settlement[] private settlements;
    mapping(address => bool) private registered;
    mapping(address => mapping(uint256 => bool)) private usedNonce;

    uint256 public ghostFunded;
    uint256 public ghostDeposited;
    uint256 public ghostWithdrawn;
    uint256 public ghostSettled;
    uint256 public ghostRefunded;

    constructor() {
        pool = new OkrwConversionPool(ISSUER, COORD, CAP);
        wallet = new Mock1271Wallet(Mock1271Wallet.Mode.Validate);
        eoa = vm.addr(OWNER_PK);
    }

    function fund(uint256 rawAmount) external {
        uint256 amount = _amount(rawAmount, CAP);
        vm.deal(ISSUER, amount);
        vm.prank(ISSUER);
        pool.fund{value: amount}();
        ghostFunded += amount;
    }

    function withdraw(uint256 rawAmount) external {
        uint256 available = _ghostAvailable();
        if (available == 0) return;
        uint256 amount = _amount(rawAmount, available);
        vm.prank(ISSUER);
        pool.withdraw(RECIPIENT, amount);
        ghostWithdrawn += amount;
    }

    function settleEOA(uint256 rawAmount, uint8 nonceSeed) external { _settle(eoa, rawAmount, nonceSeed % 32); }
    function settleERC1271(uint256 rawAmount, uint8 nonceSeed) external {
        _settle(address(wallet), rawAmount, nonceSeed % 32);
    }

    function _settle(address owner, uint256 rawAmount, uint256 nonce) private {
        if (!registered[owner] || usedNonce[owner][nonce]) return;
        uint256 available = _ghostAvailable();
        if (available == 0) return;

        OkrwConversionPool.OwnerApprovalData memory a;
        a.conversionId = keccak256(abi.encode("outbound", settlements.length));
        a.quoteHash = keccak256(abi.encode(a.conversionId, owner));
        a.partnerIdHash = PARTNER;
        a.owner = owner;
        a.amountIn = 1;
        a.amountOut = _amount(rawAmount, available < CAP ? available : CAP);
        a.recipient = RECIPIENT;
        a.nonce = nonce;
        a.deadline = block.timestamp;

        bytes32 digest = pool.ownerApprovalDigest(a);
        bytes memory sig;
        if (owner == eoa) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, digest);
            sig = abi.encodePacked(r, s, v);
        } else {
            sig = abi.encode(a.conversionId, owner, nonce);
            wallet.approve(digest, sig);
        }
        vm.prank(COORD);
        pool.settleOutboundWithOwnerApproval(a, sig);
        usedNonce[owner][nonce] = true;
        settlements.push(Settlement(a.conversionId, owner, nonce));
        ghostSettled += a.amountOut;
    }

    function revokeNonce(bool contractOwner, uint8 nonceSeed) external {
        address owner = _owner(contractOwner);
        uint256 nonce = nonceSeed % 32;
        vm.prank(owner);
        pool.revokeNonce(nonce);
        usedNonce[owner][nonce] = true;
        require(pool.usedOwnerNonces(owner, nonce), "nonce not revoked");
    }

    function depositInbound(uint256 rawAmount, uint256 rawOtherAmount) external {
        bytes32 id = keccak256(abi.encode("inbound", depositCount++));
        _deposit(id, PAYER, _amount(rawAmount, CAP));
        _deposit(id, OTHER_PAYER, _amount(rawOtherAmount, CAP));
    }

    function _deposit(bytes32 id, address payable payer, uint256 amount) private {
        vm.deal(payer, amount);
        vm.prank(payer);
        pool.depositInbound{value: amount}(id, payer);
        activeEscrows.push(ActiveEscrow(id, payer, amount));
        ghostDeposited += amount;
    }

    function releaseInbound(uint256 seed) external {
        if (activeEscrows.length == 0) return;
        uint256 index = seed % activeEscrows.length;
        ActiveEscrow memory escrow = activeEscrows[index];
        vm.prank(COORD);
        pool.releaseInbound(escrow.payer, escrow.id);
        _removeEscrow(index);
    }

    function refundInbound(uint256 seed) external {
        if (activeEscrows.length == 0) return;
        uint256 index = seed % activeEscrows.length;
        ActiveEscrow memory escrow = activeEscrows[index];
        uint256 before = escrow.payer.balance;
        vm.prank(COORD);
        pool.refundInbound(escrow.payer, escrow.id);
        require(escrow.payer.balance == before + escrow.amount, "wrong refund recipient or amount");
        _removeEscrow(index);
        ghostRefunded += escrow.amount;
    }

    function registerOwner(bool contractOwner, uint256 accountSeed) external {
        address owner = _owner(contractOwner);
        bytes32 account = bytes32(accountSeed == 0 ? 1 : accountSeed);
        vm.prank(ISSUER);
        pool.registerOwner(PARTNER, owner, account);
        registered[owner] = true;
        require(pool.registeredOwnerAccount(PARTNER, owner) == account, "owner account not bound");
    }

    function revokeOwner(bool contractOwner) external {
        address owner = _owner(contractOwner);
        vm.prank(ISSUER);
        pool.revokeOwner(PARTNER, owner);
        registered[owner] = false;
        require(!pool.isRegisteredOwner(PARTNER, owner), "owner not revoked");
    }

    function ghostActiveEscrowSum() public view returns (uint256 sum) {
        for (uint256 i = 0; i < activeEscrows.length; i++) sum += activeEscrows[i].amount;
    }

    function ghostSettlementCount() external view returns (uint256) { return settlements.length; }
    function assertActiveEscrows() external view {
        for (uint256 i = 0; i < activeEscrows.length; i++) {
            ActiveEscrow memory expected = activeEscrows[i];
            (OkrwConversionPool.EscrowState state, address payer, uint256 amount) =
                pool.getInboundEscrow(expected.payer, expected.id);
            require(state == OkrwConversionPool.EscrowState.Escrowed, "active escrow state mismatch");
            require(payer == expected.payer && amount == expected.amount, "active escrow record mismatch");
        }
    }

    function ghostSettlementAt(uint256 index) external view returns (Settlement memory) { return settlements[index]; }

    function _owner(bool contractOwner) private view returns (address) { return contractOwner ? address(wallet) : eoa; }

    function _removeEscrow(uint256 index) private {
        activeEscrows[index] = activeEscrows[activeEscrows.length - 1];
        activeEscrows.pop();
    }

    // Derive legal action bounds from inputs and the handler model, not the pool's reported liquidity.
    function _ghostAvailable() private view returns (uint256) {
        return ghostFunded + ghostDeposited - ghostWithdrawn - ghostSettled - ghostRefunded - ghostActiveEscrowSum();
    }

    function _amount(uint256 raw, uint256 limit) private pure returns (uint256) { return 1 + raw % limit; }
}

/// @custom:invariant Handler actions skip inapplicable transitions; unexpected reverts fail the campaign.
/// forge-config: default.invariant.fail-on-revert = true
contract OkrwConversionPoolInvariantTest {
    OkrwConversionPool pool;
    Handler handler;
    address[] private targets;

    function setUp() public {
        handler = new Handler();
        pool = handler.pool();
        handler.fund(1000 ether - 1);
        handler.registerOwner(false, 1);
        handler.registerOwner(true, 2);
        targetContract(address(handler));
    }

    function targetContract(address target) internal { targets.push(target); }
    function targetContracts() external view returns (address[] memory) { return targets; }

    function invariant_poolIsSolvent() public view {
        require(address(pool).balance >= pool.totalEscrowed(), "escrow undercollateralized");
    }

    function invariant_availableBalanceExcludesEscrow() public view {
        require(pool.availablePoolBalance() == address(pool).balance - pool.totalEscrowed(), "incorrect liquidity");
    }

    function invariant_escrowMatchesActiveDeposits() public view {
        require(pool.totalEscrowed() == handler.ghostActiveEscrowSum(), "active escrow sum mismatch");
        handler.assertActiveEscrows();
    }

    function invariant_nativeBalanceMatchesNetFlows() public view {
        uint256 expected = handler.ghostFunded() + handler.ghostDeposited() - handler.ghostWithdrawn()
            - handler.ghostSettled() - handler.ghostRefunded();
        require(address(pool).balance == expected, "native balance mismatch");
    }

    function invariant_eachSettlementRecordsConversionAndConsumesNonce() public view {
        uint256 count = handler.ghostSettlementCount();
        for (uint256 i = 0; i < count; i++) {
            Handler.Settlement memory settlement = handler.ghostSettlementAt(i);
            (bool settled, , ) = pool.getOutboundStatus(settlement.id);
            require(settled, "settled conversion not recorded");
            require(pool.usedOwnerNonces(settlement.owner, settlement.nonce), "settled nonce not consumed");
        }
    }
}
