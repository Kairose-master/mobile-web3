// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

import {OkrwConversionPool} from "../src/OkrwConversionPool.sol";

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function deal(address, uint256) external;
    function expectRevert(bytes calldata) external;
    function expectRevert(bytes4) external;
    function sign(uint256, bytes32) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function addr(uint256) external pure returns (address);
    function chainId(uint256) external;
    function warp(uint256) external;
    function etch(address, bytes calldata) external;
    function expectEmit(bool, bool, bool, bool, address) external;
}

/// Malicious recipient/payer that tries to re-enter the pool when receiving native OKRW.
contract Reenterer {
    OkrwConversionPool public pool;
    uint8 public mode; // 1 = re-enter settle, 2 = re-enter refundInbound
    bytes32 public id;
    bytes public reentry; // calldata for mode 1
    constructor(OkrwConversionPool p) { pool = p; }
    function arm(uint8 m, bytes32 i) external { mode = m; id = i; }
    function setReentry(bytes calldata data) external { reentry = data; }
    function doSettle(OkrwConversionPool.OwnerApprovalData calldata a, bytes calldata sig) external {
        pool.settleOutboundWithOwnerApproval(a, sig);
    }
    function doDeposit(bytes32 i) external payable { pool.depositInbound{value: msg.value}(i, payable(address(this))); }
    function doRefund(bytes32 i) external { pool.refundInbound(i); }
    receive() external payable {
        if (mode == 1) {
            (bool ok, ) = address(pool).call(reentry);
            require(ok, "re-entry refused");
        }
        else if (mode == 2) pool.refundInbound(id);
    }
}

contract Rejecter { receive() external payable { revert("no"); } }

contract OkrwConversionPoolTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 constant OKRW = 1e18;
    OkrwConversionPool pool;
    address issuer = address(0x1001);
    address coord = address(0x1002);
    address payable alice = payable(address(0x1003));
    address payable bob = payable(address(0x1004));

    function setUp() public {
        pool = new OkrwConversionPool(issuer, coord, 1000 * OKRW);
        vm.deal(issuer, 10_000 * OKRW);
        vm.deal(alice, 10_000 * OKRW);
        vm.prank(issuer);
        pool.fund{value: 5000 * OKRW}();
    }

    // ---- funding / withdraw ----
    function testFund() public view {
        require(pool.poolBalance() == 5000 * OKRW, "funded");
        require(address(pool).balance == 5000 * OKRW, "native");
        require(pool.availablePoolBalance() == 5000 * OKRW, "avail");
        require(issuer.balance == 5000 * OKRW, "issuer debited");
    }

    function testFundZeroReverts() public {
        vm.expectRevert(OkrwConversionPool.ZeroAmount.selector);
        vm.prank(issuer);
        pool.fund{value: 0}();
    }

    function testFundOnlyIssuer() public {
        vm.expectRevert(OkrwConversionPool.NotIssuer.selector);
        vm.prank(alice);
        pool.fund{value: 1}();
    }

    function testReceiveAddsLiquidity() public {
        vm.prank(alice);
        (bool ok, ) = address(pool).call{value: 3 * OKRW}("");
        require(ok, "recv");
        require(pool.availablePoolBalance() == 5003 * OKRW, "liq");
    }

    function testWithdraw() public {
        vm.expectRevert(OkrwConversionPool.NotIssuer.selector);
        vm.prank(alice);
        pool.withdraw(alice, 1);
        vm.prank(issuer);
        pool.withdraw(bob, 2000 * OKRW);
        require(pool.poolBalance() == 3000 * OKRW, "withdrawn");
        require(bob.balance == 2000 * OKRW, "bob");
    }

    function testCannotWithdrawEscrowedFunds() public {
        vm.prank(alice);
        pool.depositInbound{value: 500 * OKRW}(bytes32("in1"), alice);
        require(pool.poolBalance() == 5500 * OKRW, "bal");
        require(pool.availablePoolBalance() == 5000 * OKRW, "avail");
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, 5000 * OKRW, 5001 * OKRW));
        vm.prank(issuer);
        pool.withdraw(bob, 5001 * OKRW);
        vm.prank(issuer);
        pool.withdraw(bob, 5000 * OKRW);
        require(pool.poolBalance() == 500 * OKRW && pool.totalEscrowed() == 500 * OKRW, "escrow intact");
        // refund still works after the drain
        vm.prank(coord);
        pool.refundInbound(bytes32("in1"));
        require(pool.poolBalance() == 0, "empty");
    }

    // ---- outbound ----
    function testSettleAndStatus() public {
        uint256 before = alice.balance;
        _settleTo(bytes32("c1"), alice, 700 * OKRW);
        require(alice.balance == before + 700 * OKRW, "recv");
        (bool s, address r, uint256 a) = pool.getOutboundStatus(bytes32("c1"));
        require(s && r == alice && a == 700 * OKRW, "status");
        (bool s2, , ) = pool.getOutboundStatus(bytes32("nope"));
        require(!s2, "unknown");
    }

    function testSettleCannotUseEscrowedFunds() public {
        vm.prank(issuer);
        pool.withdraw(bob, 4900 * OKRW); // 100 available
        vm.prank(alice);
        pool.depositInbound{value: 500 * OKRW}(bytes32("in"), alice);
        _settleToReverts(
            bytes32("c"), bob, 200 * OKRW,
            abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, 100 * OKRW, 200 * OKRW)
        );
    }

    function testDuplicateSettleReverts() public {
        _settleTo(bytes32("c1"), alice, 100);
        // A fresh nonce and a valid signature, so only the conversion id can stop the second payment.
        OkrwConversionPool.OwnerApprovalData memory a = _approvalTo(bytes32("c1"), alice, 100);
        a.nonce = uint256(keccak256("unused nonce"));
        bytes memory sig = _sign(OWNER_PK, a);
        require(pool.verifyOwnerApproval(a, sig) && !pool.usedOwnerNonces(a.owner, a.nonce), "valid approval, unused nonce");
        _settleReverts(a, sig, abi.encodeWithSelector(OkrwConversionPool.DuplicateConversion.selector, bytes32("c1")));
    }

    function testPerTxCap() public {
        _settleToReverts(
            bytes32("c2"), alice, 1001 * OKRW,
            abi.encodeWithSelector(OkrwConversionPool.ExceedsPerTxCap.selector, 1001 * OKRW, 1000 * OKRW)
        );
        vm.prank(issuer);
        pool.setMaxPerTx(2000 * OKRW);
        _settleTo(bytes32("c2"), alice, 1001 * OKRW);
    }

    function testSettleZeroChecks() public {
        _settleToReverts(bytes32("z"), alice, 0, _err(OkrwConversionPool.ZeroAmount.selector));
        _settleToReverts(bytes32("z"), address(0), 1, _err(OkrwConversionPool.ZeroAddress.selector));
    }

    function testSettleRecipientRejects() public {
        Rejecter rj = new Rejecter();
        _settleToReverts(bytes32("rj"), address(rj), 1, _err(OkrwConversionPool.TransferFailed.selector));
        (bool s, , ) = pool.getOutboundStatus(bytes32("rj"));
        require(!s, "rolled back");
    }

    function testInsufficientLiquidity() public {
        vm.prank(issuer);
        pool.setMaxPerTx(1_000_000 * OKRW);
        _settleToReverts(
            bytes32("c5"), alice, 6000 * OKRW,
            abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, 5000 * OKRW, 6000 * OKRW)
        );
    }

    // ---- inbound ----
    function testDepositRelease() public {
        vm.prank(alice);
        pool.depositInbound{value: 300 * OKRW}(bytes32("in1"), alice);
        (OkrwConversionPool.EscrowState st, address p, uint256 a) = pool.getInboundEscrow(bytes32("in1"));
        require(st == OkrwConversionPool.EscrowState.Escrowed && p == alice && a == 300 * OKRW, "escrowed");
        require(pool.totalEscrowed() == 300 * OKRW, "total");
        vm.prank(coord);
        pool.releaseInbound(bytes32("in1"));
        (st, , ) = pool.getInboundEscrow(bytes32("in1"));
        require(st == OkrwConversionPool.EscrowState.Released, "released");
        require(pool.totalEscrowed() == 0 && pool.availablePoolBalance() == 5300 * OKRW, "liquidity");
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InvalidEscrowState.selector, bytes32("in1"), OkrwConversionPool.EscrowState.Released));
        vm.prank(coord);
        pool.refundInbound(bytes32("in1"));
    }

    function testDepositRefund() public {
        uint256 before = alice.balance;
        vm.prank(alice);
        pool.depositInbound{value: 300 * OKRW}(bytes32("in2"), alice);
        require(alice.balance == before - 300 * OKRW, "debited");
        vm.prank(coord);
        pool.refundInbound(bytes32("in2"));
        require(alice.balance == before, "refunded");
        (OkrwConversionPool.EscrowState st, , ) = pool.getInboundEscrow(bytes32("in2"));
        require(st == OkrwConversionPool.EscrowState.Refunded, "state");
        require(pool.poolBalance() == 5000 * OKRW && pool.totalEscrowed() == 0, "pool");
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InvalidEscrowState.selector, bytes32("in2"), OkrwConversionPool.EscrowState.Refunded));
        vm.prank(coord);
        pool.releaseInbound(bytes32("in2"));
    }

    function testDuplicateDepositReverts() public {
        vm.prank(alice);
        pool.depositInbound{value: 1}(bytes32("d"), alice);
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.DuplicateConversion.selector, bytes32("d")));
        vm.prank(alice);
        pool.depositInbound{value: 1}(bytes32("d"), alice);
        // also after release, the id cannot be reused
        vm.prank(coord);
        pool.releaseInbound(bytes32("d"));
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.DuplicateConversion.selector, bytes32("d")));
        vm.prank(alice);
        pool.depositInbound{value: 1}(bytes32("d"), alice);
    }

    function testDepositValidation() public {
        vm.startPrank(alice);
        vm.expectRevert(OkrwConversionPool.ZeroAmount.selector);
        pool.depositInbound{value: 0}(bytes32("v"), alice);
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        pool.depositInbound{value: 1}(bytes32("v"), payable(address(0)));
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.ExceedsPerTxCap.selector, 1001 * OKRW, 1000 * OKRW));
        pool.depositInbound{value: 1001 * OKRW}(bytes32("v"), alice);
        vm.stopPrank();
    }

    function testUnknownEscrowReverts() public {
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InvalidEscrowState.selector, bytes32("x"), OkrwConversionPool.EscrowState.None));
        vm.prank(coord);
        pool.releaseInbound(bytes32("x"));
    }

    // ---- access control ----
    function testUnauthorizedCallers() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approvalTo(bytes32("u"), alice, 1);
        bytes memory sig = _sign(OWNER_PK, a);
        vm.startPrank(alice);
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        pool.settleOutboundWithOwnerApproval(a, sig);
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        pool.releaseInbound(bytes32("u"));
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        pool.refundInbound(bytes32("u"));
        vm.expectRevert(OkrwConversionPool.NotIssuer.selector);
        pool.setCoordinator(alice);
        vm.expectRevert(OkrwConversionPool.NotIssuer.selector);
        pool.setMaxPerTx(1);
        vm.expectRevert(OkrwConversionPool.NotIssuer.selector);
        pool.setPaused(true);
        vm.stopPrank();
    }

    function testSetCoordinator() public {
        vm.prank(issuer);
        pool.setCoordinator(bob);
        OkrwConversionPool.OwnerApprovalData memory a = _approvalTo(bytes32("sc"), alice, 1);
        bytes memory sig = _sign(OWNER_PK, a);
        _settleReverts(a, sig, _err(OkrwConversionPool.NotCoordinator.selector)); // the old coordinator
        vm.prank(bob);
        pool.settleOutboundWithOwnerApproval(a, sig);
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        vm.prank(issuer);
        pool.setCoordinator(address(0));
    }

    function testPause() public {
        vm.prank(issuer);
        pool.setPaused(true);
        _settleToReverts(bytes32("c4"), alice, 1, _err(OkrwConversionPool.Paused.selector));
        vm.expectRevert(OkrwConversionPool.Paused.selector);
        vm.prank(alice);
        pool.depositInbound{value: 1}(bytes32("p"), alice);
        vm.prank(issuer);
        pool.setPaused(false);
        _settleTo(bytes32("c4"), alice, 1);
    }

    function testConstructorRejectsZero() public {
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        new OkrwConversionPool(address(0), coord, 1);
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        new OkrwConversionPool(issuer, address(0), 1);
    }

    // ---- reentrancy ----
    function testReentrancyOnRefund() public {
        Reenterer r = new Reenterer(pool);
        vm.prank(issuer);
        pool.setCoordinator(address(r));
        vm.deal(address(this), 100 * OKRW);
        bytes32 id = bytes32("rr");
        r.doDeposit{value: 100 * OKRW}(id);
        r.arm(2, id);
        vm.expectRevert(OkrwConversionPool.TransferFailed.selector);
        r.doRefund(id);
        (OkrwConversionPool.EscrowState st, , uint256 a) = pool.getInboundEscrow(id);
        require(st == OkrwConversionPool.EscrowState.Escrowed && a == 100 * OKRW, "still escrowed");
        require(pool.totalEscrowed() == 100 * OKRW && pool.poolBalance() == 5100 * OKRW, "no double refund");
        r.arm(0, bytes32(0));
        r.doRefund(id);
        require(address(r).balance == 100 * OKRW && pool.poolBalance() == 5000 * OKRW, "single refund");
    }

    // ---- EIP-712 owner approval (App2App Protocol v1) ----
    event Settled(bytes32 indexed conversionId, address indexed recipient, uint256 amount);
    event OwnerApprovalSettled(
        bytes32 indexed conversionId, address indexed owner, bytes32 indexed partnerIdHash,
        uint256 nonce, address recipient, uint256 amountOut
    );
    event OwnerNonceRevoked(address indexed owner, uint256 indexed nonce);

    uint256 constant OWNER_PK = 0xA11CE;
    uint256 constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function _approval() internal view returns (OkrwConversionPool.OwnerApprovalData memory a) {
        a.conversionId = keccak256("conversion-1");
        a.quoteHash = keccak256("quote-1");
        a.partnerIdHash = keccak256("partner-a");
        a.owner = vm.addr(OWNER_PK);
        a.agent = address(0xA6E27);
        a.agentIdHash = keccak256("agent-1");
        a.direction = 0;
        a.amountIn = 1000;
        a.amountOut = 700 * OKRW;
        a.recipient = bob;
        a.nonce = 7;
        a.deadline = block.timestamp + 1 hours;
    }

    function _sign(uint256 pk, OkrwConversionPool.OwnerApprovalData memory a) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, pool.ownerApprovalDigest(a));
        return abi.encodePacked(r, s, v);
    }

    function _settle(OkrwConversionPool.OwnerApprovalData memory a, bytes memory sig) internal {
        vm.prank(coord);
        pool.settleOutboundWithOwnerApproval(a, sig);
    }

    /// An approval with its own nonce per conversion id.
    function _approvalTo(bytes32 id, address recipient, uint256 amount)
        internal view returns (OkrwConversionPool.OwnerApprovalData memory a)
    {
        a = _approval();
        a.conversionId = id;
        a.recipient = recipient;
        a.amountOut = amount;
        a.nonce = uint256(id);
    }

    function _settleTo(bytes32 id, address recipient, uint256 amount) internal {
        OkrwConversionPool.OwnerApprovalData memory a = _approvalTo(id, recipient, amount);
        _settle(a, _sign(OWNER_PK, a));
    }

    function _settleToReverts(bytes32 id, address recipient, uint256 amount, bytes memory err) internal {
        OkrwConversionPool.OwnerApprovalData memory a = _approvalTo(id, recipient, amount);
        _settleReverts(a, _sign(OWNER_PK, a), err);
    }

    /// Expects settlement to revert with `err` and leave no trace.
    function _settleReverts(OkrwConversionPool.OwnerApprovalData memory a, bytes memory sig, bytes memory err) internal {
        uint256 balanceBefore = pool.poolBalance();
        bool nonceBefore = pool.usedOwnerNonces(a.owner, a.nonce);
        (bool settledBefore, , ) = pool.getOutboundStatus(a.conversionId);
        vm.expectRevert(err);
        _settle(a, sig);
        (bool settledAfter, , ) = pool.getOutboundStatus(a.conversionId);
        require(pool.poolBalance() == balanceBefore, "funds moved");
        require(pool.usedOwnerNonces(a.owner, a.nonce) == nonceBefore, "nonce changed");
        require(settledAfter == settledBefore, "settlement changed");
    }

    function _err(bytes4 selector) internal pure returns (bytes memory) { return abi.encodeWithSelector(selector); }

    /// Expected hashes were generated with viem's hashStruct / hashTypedData, independently of this contract.
    function testOwnerApprovalMatchesViemVectors() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        a.owner = address(0xA11CE);
        a.deadline = 2_000_000_000;
        require(
            pool.hashOwnerApproval(a) == 0x43f63461b6c21fd2493457e72509d1fa562e5658e071e34b95734b9e3e80331c, "struct hash"
        );
        vm.chainId(31337);
        vm.etch(address(0xC0DE), address(pool).code); // pins verifyingContract
        require(
            OkrwConversionPool(payable(address(0xC0DE))).ownerApprovalDigest(a)
                == 0x3c3f5d08d72dbc6df48398c393e68db4c751fb9596aeae66c2b851eb48277197,
            "digest"
        );
    }

    function testOwnerApprovalSettles() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        require(pool.verifyOwnerApproval(a, sig), "verifies");
        vm.expectEmit(true, true, true, true, address(pool));
        emit Settled(a.conversionId, bob, 700 * OKRW);
        vm.expectEmit(true, true, true, true, address(pool));
        emit OwnerApprovalSettled(a.conversionId, a.owner, a.partnerIdHash, 7, bob, 700 * OKRW);
        _settle(a, sig);
        require(bob.balance == 700 * OKRW && pool.poolBalance() == 4300 * OKRW, "paid");
        require(pool.usedOwnerNonces(a.owner, 7), "nonce used");
        (bool s, address r, uint256 amount) = pool.getOutboundStatus(a.conversionId);
        require(s && r == bob && amount == 700 * OKRW, "recorded");
    }

    function testOwnerApprovalWrongPartner() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        // Same message signed under another partner's domain salt: isolates the domain separator.
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(
            OWNER_PK,
            keccak256(
                abi.encodePacked(
                    "\x19\x01", pool.domainSeparatorForPartner(keccak256("partner-b")), pool.hashOwnerApproval(a)
                )
            )
        );
        _settleReverts(a, abi.encodePacked(r, s, v), _err(OkrwConversionPool.InvalidSignature.selector));
        a.partnerIdHash = keccak256("partner-b");
        require(!pool.verifyOwnerApproval(a, sig), "partner bound");
        _settleReverts(a, sig, _err(OkrwConversionPool.InvalidSignature.selector));
    }

    function testOwnerApprovalWrongChainId() public {
        vm.chainId(31337);
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        vm.chainId(1);
        require(!pool.verifyOwnerApproval(a, sig), "chain bound");
        _settleReverts(a, sig, _err(OkrwConversionPool.InvalidSignature.selector));
        vm.chainId(31337);
        _settle(a, sig);
    }

    function testOwnerApprovalWrongContract() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        OkrwConversionPool other = new OkrwConversionPool(issuer, coord, 1000 * OKRW);
        require(pool.verifyOwnerApproval(a, sig) && !other.verifyOwnerApproval(a, sig), "contract bound");
    }

    function testOwnerApprovalExpired() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        vm.warp(a.deadline + 1);
        _settleReverts(
            a, sig, abi.encodeWithSelector(OkrwConversionPool.ApprovalExpired.selector, a.deadline, a.deadline + 1)
        );
        vm.warp(a.deadline); // the deadline itself is still valid
        _settle(a, sig);
    }

    function testOwnerApprovalReplayedNonce() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        _settle(a, sig);
        bytes memory err = abi.encodeWithSelector(OkrwConversionPool.NonceAlreadyUsed.selector, a.owner, a.nonce);
        _settleReverts(a, sig, err);
        a.conversionId = keccak256("conversion-2"); // freshly signed conversion, reused nonce
        _settleReverts(a, _sign(OWNER_PK, a), err);
        a.nonce = 8;
        a.amountOut = 1;
        _settle(a, _sign(OWNER_PK, a));
    }

    function testOwnerApprovalRevokedNonce() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        vm.prank(alice);
        pool.revokeNonce(a.nonce); // someone else's revocation has no effect on the owner
        require(!pool.usedOwnerNonces(a.owner, a.nonce), "owner scoped");
        vm.expectEmit(true, true, true, true, address(pool));
        emit OwnerNonceRevoked(a.owner, a.nonce);
        vm.prank(a.owner);
        pool.revokeNonce(a.nonce);
        _settleReverts(a, sig, abi.encodeWithSelector(OkrwConversionPool.NonceAlreadyUsed.selector, a.owner, a.nonce));
    }

    function testOwnerApprovalTampered() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        bytes memory err = _err(OkrwConversionPool.InvalidSignature.selector);
        a.amountOut += 1;
        _settleReverts(a, sig, err);
        a.amountOut -= 1;
        a.recipient = alice;
        _settleReverts(a, sig, err);
        a.recipient = bob;
        a.agent = alice;
        _settleReverts(a, sig, err);
        a.agent = address(0xA6E27);
        a.agentIdHash = keccak256("agent-2");
        _settleReverts(a, sig, err);
        a.agentIdHash = keccak256("agent-1");
        a.nonce += 1;
        _settleReverts(a, sig, err);
        a.nonce -= 1;
        a.deadline += 1;
        _settleReverts(a, sig, err);
        a.deadline -= 1;
        _settle(a, sig); // the untampered approval is still usable
    }

    function testOwnerApprovalWrongSigner() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        _settleReverts(a, _sign(0xBAD, a), _err(OkrwConversionPool.InvalidSignature.selector));
    }

    function testOwnerApprovalHighSRejected() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes32 digest = pool.ownerApprovalDigest(a);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, digest);
        bytes32 highS = bytes32(SECP256K1_N - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        require(ecrecover(digest, flippedV, r, highS) == a.owner, "raw ecrecover accepts the malleated form");
        bytes memory sig = abi.encodePacked(r, highS, flippedV);
        require(!pool.verifyOwnerApproval(a, sig), "high s");
        _settleReverts(a, sig, _err(OkrwConversionPool.InvalidSignatureS.selector));
        // exact boundary: n/2 passes the s check, n/2 + 1 does not
        _settleReverts(
            a, abi.encodePacked(r, bytes32(SECP256K1_N / 2 + 1), v), _err(OkrwConversionPool.InvalidSignatureS.selector)
        );
        _settleReverts(
            a, abi.encodePacked(r, bytes32(SECP256K1_N / 2), v), _err(OkrwConversionPool.InvalidSignature.selector)
        );
    }

    function testOwnerApprovalMalformedSignature() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_PK, pool.ownerApprovalDigest(a));
        bytes memory badLength = _err(OkrwConversionPool.InvalidSignatureLength.selector);
        _settleReverts(a, "", badLength);
        _settleReverts(a, abi.encodePacked(r, s), badLength);
        _settleReverts(a, abi.encodePacked(r, s, v, uint8(0)), badLength);
        _settleReverts(a, abi.encodePacked(r, s, v - 27), _err(OkrwConversionPool.InvalidSignatureV.selector));
        // r = 0 makes ecrecover fail and return address(0)
        _settleReverts(a, abi.encodePacked(bytes32(0), s, v), _err(OkrwConversionPool.InvalidSignature.selector));
        require(!pool.verifyOwnerApproval(a, ""), "view returns false");
        a.owner = address(0);
        require(!pool.verifyOwnerApproval(a, abi.encodePacked(bytes32(0), s, v)), "zero owner never verifies");
    }

    function testOwnerApprovalInvalidDirection() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        a.direction = 1;
        _settleReverts(
            a, _sign(OWNER_PK, a), abi.encodeWithSelector(OkrwConversionPool.InvalidDirection.selector, uint8(1))
        );
    }

    function testOwnerApprovalOnlyCoordinator() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        vm.prank(a.owner);
        pool.settleOutboundWithOwnerApproval(a, sig);
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector); // being the named agent gives no authority
        vm.prank(a.agent);
        pool.settleOutboundWithOwnerApproval(a, sig);
    }

    function testOwnerApprovalPaused() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        bytes memory sig = _sign(OWNER_PK, a);
        vm.prank(issuer);
        pool.setPaused(true);
        _settleReverts(a, sig, _err(OkrwConversionPool.Paused.selector));
        vm.prank(a.owner);
        pool.revokeNonce(a.nonce); // owners can still revoke while paused
        require(pool.usedOwnerNonces(a.owner, a.nonce), "revoked");
    }

    function testOwnerApprovalZeroChecksAndCap() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        a.recipient = address(0);
        _settleReverts(a, _sign(OWNER_PK, a), _err(OkrwConversionPool.ZeroAddress.selector));
        a.recipient = bob;
        a.owner = address(0);
        _settleReverts(a, _sign(OWNER_PK, a), _err(OkrwConversionPool.ZeroAddress.selector));
        a = _approval();
        a.amountOut = 0;
        _settleReverts(a, _sign(OWNER_PK, a), _err(OkrwConversionPool.ZeroAmount.selector));
        a.amountOut = 1001 * OKRW;
        _settleReverts(
            a,
            _sign(OWNER_PK, a),
            abi.encodeWithSelector(OkrwConversionPool.ExceedsPerTxCap.selector, 1001 * OKRW, 1000 * OKRW)
        );
    }

    function testOwnerApprovalCannotUseEscrowedFunds() public {
        vm.prank(issuer);
        pool.withdraw(alice, 4900 * OKRW); // 100 available
        vm.prank(alice);
        pool.depositInbound{value: 900 * OKRW}(bytes32("in"), alice);
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        _settleReverts(
            a,
            _sign(OWNER_PK, a),
            abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, 100 * OKRW, 700 * OKRW)
        );
    }

    function testOwnerApprovalTransferFailureKeepsNonce() public {
        OkrwConversionPool.OwnerApprovalData memory a = _approval();
        a.recipient = address(new Rejecter());
        _settleReverts(a, _sign(OWNER_PK, a), _err(OkrwConversionPool.TransferFailed.selector));
    }

    function testOwnerApprovalReentrancy() public {
        Reenterer r = new Reenterer(pool);
        vm.prank(issuer);
        pool.setCoordinator(address(r)); // worst case: the recipient is also the coordinator
        OkrwConversionPool.OwnerApprovalData memory a = _approvalTo(bytes32("outer"), address(r), 10 * OKRW);
        OkrwConversionPool.OwnerApprovalData memory b = _approvalTo(bytes32("inner"), address(r), 5 * OKRW);
        bytes memory sigA = _sign(OWNER_PK, a);
        bytes memory sigB = _sign(OWNER_PK, b);
        r.setReentry(abi.encodeCall(pool.settleOutboundWithOwnerApproval, (b, sigB)));
        r.arm(1, bytes32(0));
        vm.expectRevert(OkrwConversionPool.TransferFailed.selector); // the refused inner call fails the transfer
        r.doSettle(a, sigA);
        (bool s, , ) = pool.getOutboundStatus(a.conversionId);
        require(!s && !pool.usedOwnerNonces(a.owner, a.nonce) && pool.poolBalance() == 5000 * OKRW, "rolled back");
        // Both approvals settle one after the other, so only the lock stopped the nested call.
        r.arm(0, bytes32(0));
        r.doSettle(a, sigA);
        r.doSettle(b, sigB);
        require(address(r).balance == 15 * OKRW, "honest path");
    }

    // ---- removed unsigned path ----
    function testLegacyUnsignedSettleSelectorDoesNotSettle() public {
        bytes4 selector = bytes4(keccak256("settle(bytes32,address,uint256)"));
        require(selector == 0xacd28cc5, "selector of the removed function");
        bytes32 id = bytes32("legacy");
        bytes memory data = abi.encodeWithSelector(selector, id, alice, 1 * OKRW);
        vm.deal(coord, 1 * OKRW);
        address[3] memory callers = [coord, issuer, address(alice)];
        for (uint256 i = 0; i < callers.length; i++) {
            for (uint256 value = 0; value < 2; value++) {
                uint256 aliceBefore = alice.balance;
                uint256 callerBefore = callers[i].balance;
                vm.prank(callers[i]);
                (bool ok, bytes memory ret) = address(pool).call{value: value}(data);
                require(!ok && ret.length == 0, "no such function");
                require(alice.balance == aliceBefore && callers[i].balance == callerBefore, "no payment");
                require(pool.poolBalance() == 5000 * OKRW, "pool unchanged");
            }
        }
        (bool s, , ) = pool.getOutboundStatus(id);
        require(!s, "not settled");
        _settleTo(id, alice, 1 * OKRW); // the same conversion settles once the owner signs it
    }
}
