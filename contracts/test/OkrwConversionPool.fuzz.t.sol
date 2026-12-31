// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

import {OkrwConversionPool} from "../src/OkrwConversionPool.sol";
import {Mock1271Wallet} from "./Mock1271Wallet.sol";
import {Vm} from "./OkrwConversionPool.t.sol";

contract OkrwConversionPoolFuzzTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 constant CAP = 1000 ether;
    uint256 constant OWNER_PK = 0xA11CE;
    bytes32 constant PARTNER = keccak256("fuzz-partner");
    bytes32 constant ACCOUNT = keccak256("fuzz-account");
    address constant ISSUER = address(0x1001);
    address constant COORD = address(0x1002);
    address constant DEPOSITOR = address(0x1003);
    address payable constant RECIPIENT = payable(address(0x1004));
    OkrwConversionPool pool;

    function setUp() public {
        pool = new OkrwConversionPool(ISSUER, COORD, CAP);
        vm.warp(30 days);
        vm.deal(ISSUER, 10 * CAP);
        vm.deal(DEPOSITOR, CAP);
        vm.startPrank(ISSUER);
        pool.fund{value: CAP}();
        pool.registerOwner(PARTNER, vm.addr(OWNER_PK), ACCOUNT);
        vm.stopPrank();
    }

    function testFuzzOutboundEOA(bytes32 id, uint128 amountIn, uint256 rawAmount, uint256 nonce, uint32 ttl) public {
        OkrwConversionPool.OwnerApprovalData memory a =
            _approval(id, nonce, _amount(rawAmount), block.timestamp + (uint256(ttl) % (7 days + 1)));
        a.amountIn = uint256(amountIn) + 1;
        _assertSettlement(a, _sign(OWNER_PK, a));
    }

    function testFuzzOutboundExpired(uint256 rawAmount, uint256 nonce, uint32 age) public {
        uint256 deadline = block.timestamp - 1 - uint256(age) % block.timestamp;
        OkrwConversionPool.OwnerApprovalData memory a = _approval(bytes32("expired"), nonce, _amount(rawAmount), deadline);
        _assertRevert(a, _sign(OWNER_PK, a), abi.encodeWithSelector(
            OkrwConversionPool.ApprovalExpired.selector, deadline, block.timestamp
        ));
    }

    function testFuzzOutboundOverCap(uint128 excess, uint256 nonce) public {
        uint256 amount = CAP + uint256(excess) + 1;
        OkrwConversionPool.OwnerApprovalData memory a = _approval(bytes32("over-cap"), nonce, amount, block.timestamp);
        _assertRevert(a, _sign(OWNER_PK, a), abi.encodeWithSelector(
            OkrwConversionPool.ExceedsPerTxCap.selector, amount, CAP
        ));
    }

    function testFuzzOutboundUnregistered(bytes32 id, uint256 rawAmount, uint256 nonce) public {
        uint256 unregisteredKey = 0xB0B;
        OkrwConversionPool.OwnerApprovalData memory a = _approval(id, nonce, _amount(rawAmount), block.timestamp);
        a.owner = vm.addr(unregisteredKey);
        bytes memory sig = _sign(unregisteredKey, a);
        require(pool.verifyOwnerApproval(a, sig), "valid unregistered signature");
        _assertRevert(a, sig, abi.encodeWithSelector(OkrwConversionPool.OwnerNotRegistered.selector, PARTNER, a.owner));
    }

    function testFuzzOutboundERC1271(bytes32 id, uint256 rawAmount, uint256 nonce, bytes calldata walletData) public {
        Mock1271Wallet wallet = new Mock1271Wallet(Mock1271Wallet.Mode.Validate);
        OkrwConversionPool.OwnerApprovalData memory a = _approval(id, nonce, _amount(rawAmount), block.timestamp);
        a.owner = address(wallet);
        vm.prank(ISSUER);
        pool.registerOwner(PARTNER, a.owner, ACCOUNT);
        bytes memory payload = bytes.concat(abi.encode(id, a.amountOut, nonce), walletData);
        wallet.approve(pool.ownerApprovalDigest(a), payload);
        _assertSettlement(a, payload);
    }

    function testFuzzDepositRelease(bytes32 id, uint256 rawAmount) public {
        uint256 amount = _deposit(id, rawAmount);
        uint256 recipientBefore = RECIPIENT.balance;
        vm.prank(COORD);
        pool.releaseInbound(id);
        _assertEscrow(id, OkrwConversionPool.EscrowState.Released, amount);
        require(pool.totalEscrowed() == 0 && pool.availablePoolBalance() == CAP + amount, "released to liquidity");
        require(address(pool).balance == CAP + amount && RECIPIENT.balance == recipientBefore, "no release transfer");
    }

    function testFuzzDepositRefund(bytes32 id, uint256 rawAmount) public {
        uint256 amount = _deposit(id, rawAmount);
        uint256 recipientBefore = RECIPIENT.balance;
        vm.prank(COORD);
        pool.refundInbound(id);
        _assertEscrow(id, OkrwConversionPool.EscrowState.Refunded, amount);
        require(pool.totalEscrowed() == 0 && pool.availablePoolBalance() == CAP, "refund preserves liquidity");
        require(address(pool).balance == CAP && RECIPIENT.balance == recipientBefore + amount, "paid escrow payer");
    }

    function testFuzzFundAndWithdrawPreserveEscrow(uint256 rawFund, uint256 rawDeposit, uint256 rawExcess) public {
        uint256 escrowed = _deposit(bytes32("protected"), rawDeposit);
        uint256 funding = _amount(rawFund);
        vm.prank(ISSUER);
        pool.fund{value: funding}();
        uint256 available = CAP + funding;
        require(pool.availablePoolBalance() == available, "only funding increases liquidity");

        uint256 requested = available + 1 + rawExcess % escrowed;
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, available, requested));
        vm.prank(ISSUER);
        pool.withdraw(RECIPIENT, requested);

        uint256 recipientBefore = RECIPIENT.balance;
        vm.prank(ISSUER);
        pool.withdraw(RECIPIENT, available);
        require(RECIPIENT.balance == recipientBefore + available, "available funds withdrawn");
        require(address(pool).balance == escrowed && pool.totalEscrowed() == escrowed, "escrow preserved");
        require(pool.availablePoolBalance() == 0, "no withdrawable funds remain");
    }

    function _approval(bytes32 id, uint256 nonce, uint256 amount, uint256 deadline)
        internal pure returns (OkrwConversionPool.OwnerApprovalData memory a)
    {
        a.conversionId = id;
        a.quoteHash = keccak256(abi.encode(id, amount));
        a.partnerIdHash = PARTNER;
        a.owner = vm.addr(OWNER_PK);
        a.amountIn = 1;
        a.amountOut = amount;
        a.recipient = RECIPIENT;
        a.nonce = nonce;
        a.deadline = deadline;
    }

    function _sign(uint256 key, OkrwConversionPool.OwnerApprovalData memory a) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, pool.ownerApprovalDigest(a));
        return abi.encodePacked(r, s, v);
    }

    function _assertSettlement(OkrwConversionPool.OwnerApprovalData memory a, bytes memory sig) internal {
        require(pool.verifyOwnerApproval(a, sig), "signature valid");
        uint256 before = RECIPIENT.balance;
        vm.prank(COORD);
        pool.settleOutboundWithOwnerApproval(a, sig);
        (bool settled, address recipient, uint256 paid) = pool.getOutboundStatus(a.conversionId);
        require(settled && recipient == RECIPIENT && paid == a.amountOut, "settlement recorded");
        require(RECIPIENT.balance == before + paid && address(pool).balance == CAP - paid, "settlement transfer");
        require(pool.usedOwnerNonces(a.owner, a.nonce), "nonce consumed");
    }

    function _assertRevert(OkrwConversionPool.OwnerApprovalData memory a, bytes memory sig, bytes memory errorData) internal {
        vm.expectRevert(errorData);
        vm.prank(COORD);
        pool.settleOutboundWithOwnerApproval(a, sig);
        (bool settled, , ) = pool.getOutboundStatus(a.conversionId);
        require(!settled && !pool.usedOwnerNonces(a.owner, a.nonce), "no settlement or nonce consumed");
        require(address(pool).balance == CAP, "no funds moved");
    }

    function _deposit(bytes32 id, uint256 rawAmount) internal returns (uint256 amount) {
        amount = _amount(rawAmount);
        uint256 before = DEPOSITOR.balance;
        vm.prank(DEPOSITOR);
        pool.depositInbound{value: amount}(id, RECIPIENT);
        _assertEscrow(id, OkrwConversionPool.EscrowState.Escrowed, amount);
        require(DEPOSITOR.balance == before - amount, "depositor debited");
        require(pool.totalEscrowed() == amount && pool.availablePoolBalance() == CAP, "escrow excluded from liquidity");
        require(address(pool).balance == CAP + amount, "pool received deposit");
    }

    function _assertEscrow(bytes32 id, OkrwConversionPool.EscrowState expected, uint256 amount) internal view {
        (OkrwConversionPool.EscrowState state, address payer, uint256 stored) = pool.getInboundEscrow(id);
        require(state == expected && payer == RECIPIENT && stored == amount, "escrow record");
    }

    function _amount(uint256 raw) internal pure returns (uint256) { return 1 + raw % CAP; }
}
