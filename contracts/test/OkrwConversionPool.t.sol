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
}

/// Malicious recipient/payer that tries to re-enter the pool when receiving native OKRW.
contract Reenterer {
    OkrwConversionPool public pool;
    uint8 public mode; // 1 = re-enter settle, 2 = re-enter refundInbound, 3 = re-enter withdraw
    bytes32 public id;
    constructor(OkrwConversionPool p) { pool = p; }
    function arm(uint8 m, bytes32 i) external { mode = m; id = i; }
    function doSettle(bytes32 i, uint256 a) external { pool.settle(i, payable(address(this)), a); }
    function doDeposit(bytes32 i) external payable { pool.depositInbound{value: msg.value}(i, payable(address(this))); }
    function doRefund(bytes32 i) external { pool.refundInbound(i); }
    receive() external payable {
        if (mode == 1) pool.settle(keccak256("again"), payable(address(this)), 1);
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
        vm.prank(coord);
        pool.settle(bytes32("c1"), alice, 700 * OKRW);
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
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, 100 * OKRW, 200 * OKRW));
        vm.prank(coord);
        pool.settle(bytes32("c"), bob, 200 * OKRW);
    }

    function testDuplicateSettleReverts() public {
        vm.prank(coord);
        pool.settle(bytes32("c1"), alice, 100);
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.DuplicateConversion.selector, bytes32("c1")));
        vm.prank(coord);
        pool.settle(bytes32("c1"), alice, 100);
    }

    function testPerTxCap() public {
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.ExceedsPerTxCap.selector, 1001 * OKRW, 1000 * OKRW));
        vm.prank(coord);
        pool.settle(bytes32("c2"), alice, 1001 * OKRW);
        vm.prank(issuer);
        pool.setMaxPerTx(2000 * OKRW);
        vm.prank(coord);
        pool.settle(bytes32("c2"), alice, 1001 * OKRW);
    }

    function testSettleZeroChecks() public {
        vm.expectRevert(OkrwConversionPool.ZeroAmount.selector);
        vm.prank(coord);
        pool.settle(bytes32("z"), alice, 0);
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        vm.prank(coord);
        pool.settle(bytes32("z"), payable(address(0)), 1);
    }

    function testSettleRecipientRejects() public {
        Rejecter rj = new Rejecter();
        vm.expectRevert(OkrwConversionPool.TransferFailed.selector);
        vm.prank(coord);
        pool.settle(bytes32("rj"), payable(address(rj)), 1);
        (bool s, , ) = pool.getOutboundStatus(bytes32("rj"));
        require(!s, "rolled back");
    }

    function testInsufficientLiquidity() public {
        vm.prank(issuer);
        pool.setMaxPerTx(1_000_000 * OKRW);
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, 5000 * OKRW, 6000 * OKRW));
        vm.prank(coord);
        pool.settle(bytes32("c5"), alice, 6000 * OKRW);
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
        vm.startPrank(alice);
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        pool.settle(bytes32("u"), alice, 1);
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
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        vm.prank(coord);
        pool.settle(bytes32("sc"), alice, 1);
        vm.prank(bob);
        pool.settle(bytes32("sc"), alice, 1);
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        vm.prank(issuer);
        pool.setCoordinator(address(0));
    }

    function testPause() public {
        vm.prank(issuer);
        pool.setPaused(true);
        vm.expectRevert(OkrwConversionPool.Paused.selector);
        vm.prank(coord);
        pool.settle(bytes32("c4"), alice, 1);
        vm.expectRevert(OkrwConversionPool.Paused.selector);
        vm.prank(alice);
        pool.depositInbound{value: 1}(bytes32("p"), alice);
        vm.prank(issuer);
        pool.setPaused(false);
        vm.prank(coord);
        pool.settle(bytes32("c4"), alice, 1);
    }

    function testConstructorRejectsZero() public {
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        new OkrwConversionPool(address(0), coord, 1);
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        new OkrwConversionPool(issuer, address(0), 1);
    }

    // ---- reentrancy ----
    function testReentrancyOnSettle() public {
        Reenterer r = new Reenterer(pool);
        vm.prank(issuer);
        pool.setCoordinator(address(r)); // worst case: attacker is the coordinator itself
        r.arm(1, bytes32(0));
        vm.expectRevert(OkrwConversionPool.TransferFailed.selector); // inner Reentrancy bubbles as failed call
        r.doSettle(bytes32("re"), 10 * OKRW);
        (bool s, , ) = pool.getOutboundStatus(bytes32("re"));
        require(!s && pool.poolBalance() == 5000 * OKRW, "no state change");
        r.arm(0, bytes32(0));
        r.doSettle(bytes32("re"), 10 * OKRW);
        require(address(r).balance == 10 * OKRW, "honest path");
    }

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
}
