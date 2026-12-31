// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.18;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";

/// Test double for a wallet that accepts one exact digest/payload pair, without imposing an EOA signature format.
contract Mock1271Wallet is IERC1271 {
    enum Mode { Validate, WrongMagic, RevertCall, EmptyReturn }

    Mode private immutable mode;
    bytes32 private expectedDigest;
    bytes32 private expectedSignatureHash;

    constructor(Mode mode_) { mode = mode_; }

    function approve(bytes32 digest, bytes calldata signature) external {
        expectedDigest = digest;
        expectedSignatureHash = keccak256(signature);
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (mode == Mode.RevertCall) revert("wallet rejected");
        if (mode == Mode.EmptyReturn) {
            assembly ("memory-safe") { return(0, 0) }
        }
        if (mode == Mode.WrongMagic || digest != expectedDigest || keccak256(signature) != expectedSignatureHash) {
            return 0xffffffff;
        }
        return IERC1271.isValidSignature.selector;
    }
}
