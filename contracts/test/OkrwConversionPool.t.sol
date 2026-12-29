// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

import {OkrwConversionPool} from "../src/OkrwConversionPool.sol";

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function expectRevert(bytes calldata) external;
    function expectRevert(bytes4) external;
}

contract MockOKRW {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external returns (bool) {
        require(balanceOf[msg.sender] >= a, "bal"); balanceOf[msg.sender] -= a; balanceOf[to] += a; return true;
    }
    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        require(balanceOf[f] >= a && allowance[f][msg.sender] >= a, "allow");
        allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a; return true;
    }
}

contract OkrwConversionPoolTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    MockOKRW token;
    OkrwConversionPool pool;
    address issuer = address(0x1001);
    address coord = address(0x1002);
    address alice = address(0x1003);

    function setUp() public {
        token = new MockOKRW();
        pool = new OkrwConversionPool(address(token), issuer, coord, 1000);
        token.mint(issuer, 10_000);
        vm.startPrank(issuer);
        token.approve(address(pool), type(uint256).max);
        pool.fund(5000);
        vm.stopPrank();
    }

    function testConfigurableToken() public view {
        require(address(pool.okrw()) == address(token), "token");
        require(pool.poolBalance() == 5000, "funded");
    }

    function testSettle() public {
        vm.prank(coord);
        pool.settle(bytes32("c1"), alice, 700);
        require(token.balanceOf(alice) == 700, "recv");
        require(pool.settled(bytes32("c1")), "flag");
    }

    function testDuplicateReverts() public {
        vm.prank(coord);
        pool.settle(bytes32("c1"), alice, 100);
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.DuplicateConversion.selector, bytes32("c1")));
        vm.prank(coord);
        pool.settle(bytes32("c1"), alice, 100);
    }

    function testPerTxCap() public {
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.ExceedsPerTxCap.selector, uint256(1001), uint256(1000)));
        vm.prank(coord);
        pool.settle(bytes32("c2"), alice, 1001);
    }

    function testOnlyCoordinator() public {
        vm.expectRevert(OkrwConversionPool.NotCoordinator.selector);
        vm.prank(alice);
        pool.settle(bytes32("c3"), alice, 1);
    }

    function testPause() public {
        vm.prank(issuer);
        pool.setPaused(true);
        vm.expectRevert(OkrwConversionPool.Paused.selector);
        vm.prank(coord);
        pool.settle(bytes32("c4"), alice, 1);
        vm.prank(issuer);
        pool.setPaused(false);
        vm.prank(coord);
        pool.settle(bytes32("c4"), alice, 1);
    }

    function testInsufficientLiquidity() public {
        vm.prank(issuer);
        pool.setMaxPerTx(1_000_000);
        vm.expectRevert(abi.encodeWithSelector(OkrwConversionPool.InsufficientLiquidity.selector, uint256(5000), uint256(6000)));
        vm.prank(coord);
        pool.settle(bytes32("c5"), alice, 6000);
    }

    function testWithdrawOnlyIssuer() public {
        vm.expectRevert(OkrwConversionPool.NotIssuer.selector);
        vm.prank(alice);
        pool.withdraw(alice, 1);
        vm.prank(issuer);
        pool.withdraw(issuer, 2000);
        require(pool.poolBalance() == 3000, "withdrawn");
    }

    function testConstructorRejectsZeroToken() public {
        vm.expectRevert(OkrwConversionPool.ZeroAddress.selector);
        new OkrwConversionPool(address(0), issuer, coord, 1);
    }
}
