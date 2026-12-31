# Maroo testnet deployment record

> **Status: Maroo testnet only, unaudited, independent prototype, not affiliated with Maroo.** A future testnet reset would erase these deployments.

| Contract | Status | What ran on it |
| :--- | :--- | :--- |
| [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) | **Current default.** Owner registry, ERC-1271 support, and payer-scoped inbound escrow (PR #17) | Registered-owner settlement, refused replay, unregistered-owner rejection, inbound deposit authorization, release and refund, and iOS LLM-agent settlement and replay rejection |
| [`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd) | **Superseded (pre-fix).** Owner registry and ERC-1271 support, but inbound escrow keyed by `conversionId` only, before PR #17 | Registered-owner settlement, refused replay, and unregistered-owner rejection |
| [`0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) | **Previous default.** No owner registry; EOA signatures only | Script runs on 2026-12-30 and 2026-12-31, each with one owner-approved settlement and one refused replay |
| [`0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732) | **Old version, retired.** 구버전(서명 없는 settle 포함, 폐기) | End-to-end run, iOS app-to-app settlement, level 1 conformance, MeshKit runs |

The current pool has its own [deployment and end-to-end transactions](#deployment-and-end-to-end-transactions). The older EOA-only pool passed a script-level [re-run on 2026-12-31](#settlement-and-replay-2026-12-31-re-run). The earlier iOS app-to-app settlement and level 1 conformance run used the retired contract; the iOS LLM-agent demo below is a separate run.

`pnpm demo:ios` always uses local Anvil and has no network option. `pnpm demo:llm-agent`, the server for the LLM agent iOS app, uses Maroo testnet and the current contract by default; `--network anvil` switches it to a local chain. MW3 Wallet must be built with `MW3_WALLET_NETWORK=maroo` to sign for Maroo testnet; the default build signs only for local Anvil. For the full steps, see [Run on Maroo testnet](../../examples/ios/README.md#run-on-maroo-testnet) ([한국어](../../examples/ios/README.ko.md#maroo-테스트넷에서-실행하기)).

## Current deployment

**Status: deployed, source verified.** Built from `e7e1287` (PR #17). The pool requires owners to be registered for the partner and accepts EOA signatures and ERC-1271 contract-wallet approvals. The public helper `inboundEscrowKey(payer, conversionId)` returns `keccak256(abi.encode(payer, conversionId))`. Only the payer or coordinator can call `depositInbound` for that payer; other callers revert with `NotPayerOrCoordinator`. The coordinator calls `releaseInbound(payer, conversionId)` or `refundInbound(payer, conversionId)` to resolve that escrow.

| Field | Value |
| :--- | :--- |
| Network | Maroo testnet, EVM chain ID `4100101` |
| Contract | [`OkrwConversionPool`](../../contracts/src/OkrwConversionPool.sol) |
| Contract address | [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) |
| Explorer source verification | Blockscout `is_verified` and `is_fully_verified` both `true`; compiler `v0.8.24+commit.e11b9ed9` |
| Deployer and issuer | [`0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb`](https://explorer-testnet.maroo.io/address/0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb) |
| Coordinator | [`0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90`](https://explorer-testnet.maroo.io/address/0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90) |
| `maxPerTx` | 100 tOKRW |
| Pool balance after the runs below | 98.9 tOKRW |

### Deployment and end-to-end transactions

| Action | Block | Transaction |
| :--- | :--- | :--- |
| Deploy the pool | `125368` | [`0x68b66435b1810078f0df2a8a04bc5cceae9cc3195d6cedb2289cada30c68586b`](https://explorer-testnet.maroo.io/tx/0x68b66435b1810078f0df2a8a04bc5cceae9cc3195d6cedb2289cada30c68586b) |
| Fund the pool with 100 tOKRW | `125370` | [`0x5c09fe8cb9ad3a25227c7d7cdd3ce800e877ff9b8a8bd682f931acaac154b8e9`](https://explorer-testnet.maroo.io/tx/0x5c09fe8cb9ad3a25227c7d7cdd3ce800e877ff9b8a8bd682f931acaac154b8e9) |
| Fund the coordinator with 40 tOKRW for gas | `125372` | [`0x9a95ca31ae5110362abe0f4c9d22e6205f89475ca6fb74d69d86fdac0d6addba`](https://explorer-testnet.maroo.io/tx/0x9a95ca31ae5110362abe0f4c9d22e6205f89475ca6fb74d69d86fdac0d6addba) |
| `registerOwner`: `maroo-testnet-partner`, demo owner `0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA` | `125397` | [`0x836d89f38faf7858bd7ea8fb0b2d8c117601c8798741b92199c4f6ffcd69afac`](https://explorer-testnet.maroo.io/tx/0x836d89f38faf7858bd7ea8fb0b2d8c117601c8798741b92199c4f6ffcd69afac) |
| Registered-owner settlement: 20 points → 0.2 tOKRW | `125400` | [`0x9cc133e3893c7b1a8a8da54662d5e6fc4d3e41360dcbc7fa4dac63fa8f9dbfbd`](https://explorer-testnet.maroo.io/tx/0x9cc133e3893c7b1a8a8da54662d5e6fc4d3e41360dcbc7fa4dac63fa8f9dbfbd) |
| Replay refused: reverted with `NonceAlreadyUsed` | `125402` | [`0x7a42f9f27e5907c015f044889ecabe5785811052ee8a9cc26028352870b3acba`](https://explorer-testnet.maroo.io/tx/0x7a42f9f27e5907c015f044889ecabe5785811052ee8a9cc26028352870b3acba) |
| `OwnerNotRegistered`: demo owner `0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA` was not registered for `starlight-quest` | `125487` | [`0x87078c158563427232fdd3af8b3bcf1d03d78cde936a70a9e2d4b004127c7032`](https://explorer-testnet.maroo.io/tx/0x87078c158563427232fdd3af8b3bcf1d03d78cde936a70a9e2d4b004127c7032) |
| `depositInbound` reverted with `NotPayerOrCoordinator`: sender was the demo owner, while the named payer was the coordinator | `125489` | [`0x0ebe195a865fd2457d6aa655c5dcf047a5b006649a0752127e972a111f43a26c`](https://explorer-testnet.maroo.io/tx/0x0ebe195a865fd2457d6aa655c5dcf047a5b006649a0752127e972a111f43a26c) |
| `depositInbound`: payer deposited 0.1 tOKRW; state `Escrowed` | `125492` | [`0x91ed95e2d79e1ed2e457de59d85283e9af9b079576c420dabef21fc411f1321f`](https://explorer-testnet.maroo.io/tx/0x91ed95e2d79e1ed2e457de59d85283e9af9b079576c420dabef21fc411f1321f) |
| `releaseInbound`: coordinator released the escrow; state `Released` | `125494` | [`0xbfbf1e699c2523b466e227483c0ad899c8730b7584b4b4b23a05fdea51a6325e`](https://explorer-testnet.maroo.io/tx/0xbfbf1e699c2523b466e227483c0ad899c8730b7584b4b4b23a05fdea51a6325e) |
| `depositInbound`: payer deposited another 0.1 tOKRW in a separate escrow | `125496` | [`0x6b0a17656926ed573a46d4e4e005c05dc5ba54054c149b761f8f3ec6bd042227`](https://explorer-testnet.maroo.io/tx/0x6b0a17656926ed573a46d4e4e005c05dc5ba54054c149b761f8f3ec6bd042227) |
| `refundInbound`: coordinator refunded the second escrow; an internal transfer returned 0.1 tOKRW to the payer; state `Refunded` | `125499` | [`0x38c24ba0f2773b3a668ab52f63da3f172e5468947ed9709bef8aa5d9f5ae5476`](https://explorer-testnet.maroo.io/tx/0x38c24ba0f2773b3a668ab52f63da3f172e5468947ed9709bef8aa5d9f5ae5476) |
| `registerOwner`: `example-partner`, simulator wallet `0xf69b1c44da63d05DDA2896CDF32291f42Cc6f5Fe` | `125604` | [`0x25549f05cdbc4672c05c7c7d1e8878c46815287f011cecd9040c06ccffa8d47e`](https://explorer-testnet.maroo.io/tx/0x25549f05cdbc4672c05c7c7d1e8878c46815287f011cecd9040c06ccffa8d47e) |
| iOS LLM-agent demo settlement: 20 points → 1 tOKRW | `125662` | [`0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e`](https://explorer-testnet.maroo.io/tx/0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e) |
| iOS LLM-agent demo replay refused: reverted with `NonceAlreadyUsed` | `125683` | [`0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958`](https://explorer-testnet.maroo.io/tx/0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958) |

## Superseded deployment (before PR #17)

**Status: superseded, source verified.** Deployed on 2026-12-31 KST. This pre-fix pool has an owner registry and supports ERC-1271 contract-wallet approvals as well as EOA signatures, but keys inbound escrow by `conversionId` only.

| Field | Value |
| :--- | :--- |
| Network | Maroo testnet, EVM chain ID `4100101` |
| Contract | [`OkrwConversionPool`](../../contracts/src/OkrwConversionPool.sol) |
| Contract address | [`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd) |
| Explorer source verification | Pass — Verified on Maroo testnet Blockscout |
| Deployer and issuer | [`0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb`](https://explorer-testnet.maroo.io/address/0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb) |
| Coordinator | [`0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90`](https://explorer-testnet.maroo.io/address/0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90) |
| Demo owner | [`0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA`](https://explorer-testnet.maroo.io/address/0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA) |
| `maxPerTx` | 100 tOKRW |
| Pool balance after E2E | 99.8 tOKRW |

### Deployment and end-to-end transactions, pre-fix pool

| Action | Block | Transaction |
| :--- | :--- | :--- |
| Deploy the pool | `76118` | [`0xb3a50fa52497c267dd47231553e6ff24d16d948d8d30270fbee2ca57ad5b8da9`](https://explorer-testnet.maroo.io/tx/0xb3a50fa52497c267dd47231553e6ff24d16d948d8d30270fbee2ca57ad5b8da9) |
| Fund the pool with 100 tOKRW | `76120` | [`0x1f074dc1a36f2efa9e076cefccc219b582a88bdbe8b66d5f436a664c78dd51f6`](https://explorer-testnet.maroo.io/tx/0x1f074dc1a36f2efa9e076cefccc219b582a88bdbe8b66d5f436a664c78dd51f6) |
| Fund the coordinator with 40 tOKRW for gas | `76122` | [`0xefe21fecfecfad87f7519c253201104aada8c0122764b4ac4e3a93a246280c13`](https://explorer-testnet.maroo.io/tx/0xefe21fecfecfad87f7519c253201104aada8c0122764b4ac4e3a93a246280c13) |
| Registered-owner settlement: 20 points → 0.2 tOKRW | `76145` | [`0x26e8f07bff51dd082e8d8ec7c111a90bd8d63f2641f713d8bb725b85ff70b83f`](https://explorer-testnet.maroo.io/tx/0x26e8f07bff51dd082e8d8ec7c111a90bd8d63f2641f713d8bb725b85ff70b83f) |
| Replay refused: reverted with `NonceAlreadyUsed` | `76147` | [`0xbb8eb9a6c892b1b8184339e281846a05dfabe0481c05e9d746bb88986d6553e4`](https://explorer-testnet.maroo.io/tx/0xbb8eb9a6c892b1b8184339e281846a05dfabe0481c05e9d746bb88986d6553e4) |
| `setPartnerRegistrar`: `starlight-quest` → `0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb` | `76214` | [`0xdfb9a505ebc62ab2987d31741a5b090a22adf9cd32f29bf7750a7ec3eb82671e`](https://explorer-testnet.maroo.io/tx/0xdfb9a505ebc62ab2987d31741a5b090a22adf9cd32f29bf7750a7ec3eb82671e) |
| Unregistered owner [`0xf78615c9348F341144c707E60839c205f4B80FF4`](https://explorer-testnet.maroo.io/address/0xf78615c9348F341144c707E60839c205f4B80FF4) rejected: reverted with `OwnerNotRegistered` | `76216` | [`0x031cfae2388f5d63f603c3d7e09e8184742ce64e8400765fcdbc92140a9d02c8`](https://explorer-testnet.maroo.io/tx/0x031cfae2388f5d63f603c3d7e09e8184742ce64e8400765fcdbc92140a9d02c8) |
| `registerOwner`: `starlight-quest`, `0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA` | `76231` | [`0x1eada8fe218d6ea30d8c748afcd3795efd67818c1bdc669ddd2709950f5c465b`](https://explorer-testnet.maroo.io/tx/0x1eada8fe218d6ea30d8c748afcd3795efd67818c1bdc669ddd2709950f5c465b) |

The demo owner was registered for the partner used in the block `76145` settlement in block `76143`: [`0x3262d4fe9a1202abca1b829e2fd91a2f646eef07079aeee01bd01540225dd251`](https://explorer-testnet.maroo.io/tx/0x3262d4fe9a1202abca1b829e2fd91a2f646eef07079aeee01bd01540225dd251). The `starlight-quest` registration above was a separate, later transaction.

## Previous contract (no owner registry / EOA-only)

**Status: complete, source verified.** Deployed on 2026-12-30.

| Field | Value |
| :--- | :--- |
| Contract | `OkrwConversionPool` (previous version) |
| Contract address | [`0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) |
| Deployment transaction | [`0x610ee30dd9f41159d589713525e00b01b2ab73c442968ff35f154761049a7adc`](https://explorer-testnet.maroo.io/tx/0x610ee30dd9f41159d589713525e00b01b2ab73c442968ff35f154761049a7adc) |
| Block and time | `30374`, 2026-12-30 23:35:38 KST |
| Source commit | `98a9cab927a0e1df358e4002b35d649b119a55c4` |
| Deployer and issuer (same address) | [`0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb`](https://explorer-testnet.maroo.io/address/0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb) |
| Coordinator | [`0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90`](https://explorer-testnet.maroo.io/address/0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90) |
| `maxPerTx` | 100 tOKRW |
| Pool funding | 1 tOKRW, block `30378`: [`0x53c0b7c7cf4b94c4ab29d039891e827b67c64db07253b3e2a444b1be962e4e7d`](https://explorer-testnet.maroo.io/tx/0x53c0b7c7cf4b94c4ab29d039891e827b67c64db07253b3e2a444b1be962e4e7d) |
| Coordinator gas funding | 6 tOKRW, block `30381`: [`0x54328d460896e08b37eba8e5e0ec6ff2b8e4cf7cd7c04e2b6acbf81244790d13`](https://explorer-testnet.maroo.io/tx/0x54328d460896e08b37eba8e5e0ec6ff2b8e4cf7cd7c04e2b6acbf81244790d13) |
| Explorer source verification | Fully verified (`is_verified` and `is_fully_verified` are `true`), Solidity v0.8.24, 2026-12-30 23:35:50 KST |

The verified source on the explorer is identical to `OkrwConversionPool.sol` at that commit. Its only outbound payment function is `settleOutboundWithOwnerApproval`, which requires an owner's EIP-712 signature.

### Settlement and replay, previous contract

**Status: passed.** First run on the previous contract, on 2026-12-30, with the repository's end-to-end script. The owner is [`0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA`](https://explorer-testnet.maroo.io/address/0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA).

| Step | Result | Evidence |
| :--- | :--- | :--- |
| 1. Rejection | The owner did not sign. Submitting the request without an approval was refused with `MW3_INVALID_SCHEMA`. Balances did not change and there was no settlement transaction | Conversion `0xb9369eca4fd06f990865c5714c9468fa1d724c935a41e99c5d1a338b1cc7ad65`, quote hash `0x7066e345d42919466485db17f5eeb3b5e03250d42c363c5c349b3baf8456e79b` |
| 2. Quote and signature | The owner signed an EIP-712 approval for a quote of 20 points to 0.2 tOKRW | Conversion `0xa35c65d5e80ae61f22254766956e82cd89903d9083541a24273d8899ee7c98e9`, quote hash `0x6bd52197e2e251ac26388f836c0c66580b4a265789f98cb593c4ed526ae7fb48`, approval digest `0x8f534c31d77162cc4c7cd8ab06b4d0f72735d9f578779a771fdae0a9c9c07e6e` |
| 3. Settlement | `settleOutboundWithOwnerApproval` succeeded and the owner received 0.2 tOKRW | Block `30403`, 23:36:08 KST: [`0x768fba4f2c836a6d097ad0dfd6c5ddd7a2edca843001db59b30dd1d43d313c13`](https://explorer-testnet.maroo.io/tx/0x768fba4f2c836a6d097ad0dfd6c5ddd7a2edca843001db59b30dd1d43d313c13) |
| 4. Replay refused | The same approval was submitted again. The transaction was mined and reverted with `NonceAlreadyUsed`, and no tOKRW left the pool | Block `30405`, 23:36:10 KST: [`0xbc1e5327f6bfd08e555a0e865fa0568a6311d97b3013beb19170f3015328b28b`](https://explorer-testnet.maroo.io/tx/0xbc1e5327f6bfd08e555a0e865fa0568a6311d97b3013beb19170f3015328b28b) |

| Balance | Before | After settlement | After replay |
| :--- | :--- | :--- | :--- |
| Owner | 4 tOKRW | 4.2 tOKRW | 4.2 tOKRW |
| Pool | 1 tOKRW | 0.8 tOKRW | 0.8 tOKRW |
| Coordinator (pays gas) | 12.787525 tOKRW | 10.851166 tOKRW | 9.640945 tOKRW |
| Owner points | 1000000 | 999980 | 999980 |

### Settlement and replay, 2026-12-31 re-run

**Status: passed (`ok: true`).** Run on 2026-12-31 on the previous contract, chain ID `4100101`, from a checkout whose tree is identical to `main` at `c5d2594`:

```bash
MAROO_CONVERSION_POOL_ADDRESS=0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF pnpm maroo:e2e --points 20
```

This is the script path. It mirrors the owner-approval flow of the two iOS apps (reject, approve with EIP-712, settle, refuse the replay), but it did not run the apps. The two iOS apps have no recorded run on this contract.

The owner is [`0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA`](https://explorer-testnet.maroo.io/address/0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA). The coordinator, [`0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90`](https://explorer-testnet.maroo.io/address/0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90), submitted both transactions. The receipts, blocks and pool balance were checked afterwards against the public RPC.

| Step | Result | Evidence |
| :--- | :--- | :--- |
| 1. Rejection | The owner did not sign. Submitting the request without an approval was refused with `MW3_INVALID_SCHEMA`. Balances did not change and there was no settlement transaction | Conversion `0x3684d4f57b36a077c1cad3f56c9e40934b5077fc50020ba35947b44af7411daa`, quote hash `0xa8c6de4c578c8d2146cfb205158e287e4f803b60719a4ddf50cfe56ab5e25c35` |
| 2. Quote and signature | The owner signed an EIP-712 approval for a quote of 20 points to 0.2 tOKRW | Conversion `0xd50e4815081b48416aa7e30f5bb8608dda22b7368b4fd217f0cea6cf7945b907`, quote hash `0x090f6baaacf340490ee5da5e5b07db16c79eb7a0ec45d64577f16555fd6ac858`, approval digest `0x669dfb2ec82d4b219fcb97a80adefa4c3046c5fddc5f4bbd000a50a4d05d6fb1` |
| 3. Settlement | `settleOutboundWithOwnerApproval` (selector `0xfe4f1ff4`) succeeded, the pool emitted 2 logs and the owner received 0.2 tOKRW | Block `74632`, 12:03:52 KST: [`0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b) |
| 4. Replay refused | The same approval was submitted again. The transaction was mined and reverted (status `0x0`) with `NonceAlreadyUsed`, and no tOKRW left the pool | Block `74634`, 12:03:55 KST: [`0x6e44c68e9a6abd060dfec968296f23bc6276f6b6d96c137ed23f4b41e6d7085c`](https://explorer-testnet.maroo.io/tx/0x6e44c68e9a6abd060dfec968296f23bc6276f6b6d96c137ed23f4b41e6d7085c) |

| Balance | Before | After settlement | After replay |
| :--- | :--- | :--- | :--- |
| Owner | 4.2 tOKRW | 4.4 tOKRW | 4.4 tOKRW |
| Pool | 0.8 tOKRW | 0.6 tOKRW | 0.6 tOKRW |
| Coordinator (pays gas) | 9.640945 tOKRW | 7.704406 tOKRW | 6.494077 tOKRW |
| Owner points | 1000000 | 999980 | 999980 |

The previous pool held 0.6 tOKRW after the re-run. That balance does not apply to the current deployment. Check the funding of the pool you are using before running demos or conformance against it.

## Network

Values after the testnet reset of 2026-12-30.

| Field | Value |
| :--- | :--- |
| EVM chain ID | `4100101` (`0x3e9005`) |
| Cosmos chain ID | `maroo-testnet-2` |
| RPC | <https://rpc-testnet.maroo.io> |
| Explorer | <https://explorer-testnet.maroo.io> |
| Faucet | <https://faucet.maroo.io>: connect a wallet, complete Google reCAPTCHA, receive 5,000 tOKRW per request |
| Native coin | tOKRW, 18 decimals, not an ERC-20 token |
| `IOkrw` precompile | `0x0410000000000000000000000000000000001000` |
| `IAgent` precompile | `0x0410000000000000000000000000000000004000` |

Sources: [Maroo testnet access](https://docs.maroo.io/en/resources/network/testnet-access) and [Maroo deployed contracts](https://docs.maroo.io/en/resources/contracts/deployed-contracts). On 2026-12-30, `eth_chainId` on the public RPC returned `0x3e9005`, and the [Maroo REST node info](https://api-testnet.maroo.io/cosmos/base/tendermint/v1beta1/node_info) reported `maroo-testnet-2`.

### Values that no longer apply

| Field | Before the reset | Now |
| :--- | :--- | :--- |
| EVM chain ID | `450815` | `4100101` |
| `IOkrw` precompile | `0x1000000000000000000000000000000000000001` | `0x0410000000000000000000000000000000001000` |
| `IAgent` precompile | `0x100000000000000000000000000000000000000A` | `0x0410000000000000000000000000000000004000` |

## Scripts and keys

The scripts are in `scripts/maroo-testnet/`:

```bash
pnpm build
pnpm maroo:deploy --dry-run    # check the chain and estimate costs; sends nothing
pnpm maroo:deploy --verify     # deploy, fund and verify the source
pnpm maroo:e2e                 # end-to-end run
pnpm maroo:partner --conformance --level 1
```

Every command except `pnpm build` and the dry run can send testnet transactions. Rerunning the deploy command completes missing steps and does not deploy again unless `--new` is set. The deployer account needs tOKRW for gas; the faucet requires a person to connect a wallet and complete a reCAPTCHA.

`maroo:e2e` and `maroo:partner` have no built-in pool address. They use `MAROO_CONVERSION_POOL_ADDRESS`, from the shell or the env file, then the local record from `maroo:deploy`. To use the current pool, set it explicitly, and check that your env file does not still name the old contract:

```bash
MAROO_CONVERSION_POOL_ADDRESS=0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF pnpm maroo:e2e --points 20   # 0.2 tOKRW
```

The scripts load keys from `~/.mobile-web3/maroo-testnet.env`, a file outside the repository. Never commit that file or paste a private key into this record. Use keys created only for this testnet.

## Old contract (retired)

> **구버전(서명 없는 settle 포함, 폐기)**: [`0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732)
>
> This contract was built from commit `542511d` and includes `settle(bytes32,address,uint256)`, which lets the coordinator pay without an owner signature. "Retired" means this repository no longer uses it: it still exists on-chain and was not paused as of 2026-12-30. Do not use or fund it.

Everything in this section is a historical record of the old contract. The settlements used `settleOutboundWithOwnerApproval`, whose interface is the same in the current contract. The [MeshKit example](../../examples/meshkit/README.md#maroo-testnet-run) records two more settlements on it.

### Deployment, old contract

> Retired contract `0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`: 구버전(서명 없는 settle 포함, 폐기)

**Status: complete.** This contract is no longer the default. Deployed with `forge` through `pnpm maroo:deploy`.

| Field | Value |
| :--- | :--- |
| Contract | [`OkrwConversionPool`](../../contracts/src/OkrwConversionPool.sol) |
| Contract address | [`0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732) |
| Deployment transaction | [`0x2ed063819aff3c0dd11685bbcb2ab2b8c52b714dcd26d4adfd16114a22e1db53`](https://explorer-testnet.maroo.io/tx/0x2ed063819aff3c0dd11685bbcb2ab2b8c52b714dcd26d4adfd16114a22e1db53) |
| Block and time | `16479`, 2026-12-30 19:41:04 KST |
| Source commit | `542511d1bdcd1cc94830f3a3ae2eaf1cbef49707` |
| Deployer and issuer (same address) | [`0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb`](https://explorer-testnet.maroo.io/address/0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb) |
| Coordinator | [`0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90`](https://explorer-testnet.maroo.io/address/0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90) |
| `maxPerTx` | 100 tOKRW |
| Pool funding | 20 tOKRW, block `16482`: [`0x87653c9064ddd43887dbc884fcad049064aef22cc1092a8350b27b7faeecdd56`](https://explorer-testnet.maroo.io/tx/0x87653c9064ddd43887dbc884fcad049064aef22cc1092a8350b27b7faeecdd56) |
| Coordinator gas funding | 40 tOKRW, block `16484`: [`0x9ffc978d4eebdfd763a878857dcccd3cd3e7a91c78cd7176fe4cd00905d6a232`](https://explorer-testnet.maroo.io/tx/0x9ffc978d4eebdfd763a878857dcccd3cd3e7a91c78cd7176fe4cd00905d6a232) |
| Explorer source verification | Fully verified (`is_verified` and `is_fully_verified` are `true`), Solidity v0.8.24, 2026-12-30 19:41:18 KST |

RPC receipts confirm that every transaction in this old-contract section succeeded, except the replay in the end-to-end run, which was mined and reverted as intended.

### End-to-end run, old contract

> Retired contract `0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`: 구버전(서명 없는 settle 포함, 폐기)

**Status: passed.** Run on 2026-12-30 with `pnpm maroo:e2e` from the same commit, `542511d`. The owner is [`0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA`](https://explorer-testnet.maroo.io/address/0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA).

| Step | Result | Evidence |
| :--- | :--- | :--- |
| 1. Rejection | The owner did not sign. Submitting the request without an approval was refused with HTTP 400 `MW3_INVALID_SCHEMA`. Balances did not change and there was no settlement transaction | Conversion `0x5015db636f7299f91a484d546ae369ea31dd6d6631d1dbfc68efea5f03ffe0f1`, quote hash `0x6fa19c5bcd69428da2cfdeb00bc28c4b3f3db344cec0c7989737f1a40b98e0ac` |
| 2. Quote | The partner server returned a quote for an outbound conversion of 200 points to 2 tOKRW | Quote hash `0x92f4974a5dd00c9b444bd2a01f064146d8aac145d5d98e7c45874896f6e258d3` |
| 3. Owner EIP-712 signature | The owner signed an `OwnerApproval` for that quote, bound to chain ID `4100101` and the contract address | Conversion `0x5fbdabdf295707fecb1b717f25d9a65b79b9c880e478f85d5bc8104565b665b3`, approval digest `0x100d26255af6dc009b2fde19e40d65e4af84de16bd8f595d1aa962fc2f2e11d3` |
| 4. `settleOutboundWithOwnerApproval` | The coordinator submitted the approval, the owner received 2 tOKRW, and `OwnerApprovalSettled` was emitted | Block `16497`: [`0xdf6fcbaec7117c513756cbdafca1351d3353d9c80e4c111f9c8746e85ea21726`](https://explorer-testnet.maroo.io/tx/0xdf6fcbaec7117c513756cbdafca1351d3353d9c80e4c111f9c8746e85ea21726) |
| 5. Replay refused | The same approval was submitted again. The transaction was mined and reverted, and no tOKRW left the pool | Block `16500`: [`0x858a040f3c30f07e04488c5ca7126ac2f19c35c1653b10f36340a3aab96db697`](https://explorer-testnet.maroo.io/tx/0x858a040f3c30f07e04488c5ca7126ac2f19c35c1653b10f36340a3aab96db697) |

The replay's revert reason, `NonceAlreadyUsed`, was read by repeating the call with `eth_call`. The receipt itself shows only that the transaction reverted.

| Balance | Before | After settlement | After replay |
| :--- | :--- | :--- | :--- |
| Owner | 0 tOKRW | 2 tOKRW | 2 tOKRW |
| Pool | 20 tOKRW | 18 tOKRW | 18 tOKRW |
| Coordinator (pays gas) | 40 tOKRW | 37.838641 tOKRW | 36.487795 tOKRW |
| Owner points | 1000000 | 999800 | 999800 |

### iOS app-to-app settlement, old contract

> Retired contract `0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`: 구버전(서명 없는 settle 포함, 폐기)

**Status: confirmed by the maintainer.** On 2026-12-30 a conversion between two iOS apps settled on the old contract, [`0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732). It has not been repeated with the iOS apps on the current contract. The apps' part is the maintainer's report; the transaction data below was read from the explorer and the public RPC.

| Field | Value |
| :--- | :--- |
| Transaction | [`0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d) |
| Block and time | `22394`, 2026-12-30 21:20:54 KST |
| Function and result | `settleOutboundWithOwnerApproval`, succeeded, emitted `Settled` and `OwnerApprovalSettled` |
| Conversion | 40 points to 2 tOKRW, `0xacf116ddcd5d25e200578c9c03266f83d89433079c52d798795be4ba1b378134` |
| Owner and recipient | [`0xf69b1c44da63d05DDA2896CDF32291f42Cc6f5Fe`](https://explorer-testnet.maroo.io/address/0xf69b1c44da63d05DDA2896CDF32291f42Cc6f5Fe) |
| Submitted by | The coordinator, `0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90` |

The transaction does not show which app or wallet build produced the signature. To run the iOS flow on Maroo testnet now, [build MW3 Wallet with `MW3_WALLET_NETWORK=maroo`](../../examples/ios/README.md#run-on-maroo-testnet). That option was added after this settlement.

### Conformance run, old contract

> Retired contract `0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`: 구버전(서명 없는 settle 포함, 폐기)

**Status: level 1 passed.** This run checked a partner server that settled on the old contract, chain ID `4100101`. It has not been repeated on the current contract:

```bash
pnpm maroo:partner --conformance --level 1
```

| Field | Value |
| :--- | :--- |
| Date | 2026-12-30 |
| Source commit | `542511d` |
| Partner ID | `maroo-testnet-partner` |
| Result | 19 passed, 0 failed, 7 skipped |

All 7 skipped checks are level 2, which was not selected:

- `mandate.within-limit`
- `mandate.invalid-signature`
- `mandate.over-limit`
- `mandate.revoked`
- `webhook.signed`
- `state.cancel-after-settled`
- `state.reverse`

The testnet partner server does not support inbound conversions or reversals.

The run settled 4 conversions on chain:

| Block | Transaction |
| :--- | :--- |
| `16510` | [`0x7c3214b54595cebef143b0c6213a9f9070878a2dce5c82451b0b8ac0d3ef9e45`](https://explorer-testnet.maroo.io/tx/0x7c3214b54595cebef143b0c6213a9f9070878a2dce5c82451b0b8ac0d3ef9e45) |
| `16514` | [`0xc58303eb7c8822705389c53f59374bc3c0459cc6e532eedb9a6c29e80720d94b`](https://explorer-testnet.maroo.io/tx/0xc58303eb7c8822705389c53f59374bc3c0459cc6e532eedb9a6c29e80720d94b) |
| `16517` | [`0xbf09603593448559cf85464c1aa146ccd47be3900254051924546bb3a0bf7db8`](https://explorer-testnet.maroo.io/tx/0xbf09603593448559cf85464c1aa146ccd47be3900254051924546bb3a0bf7db8) |
| `16519` | [`0xdb9923866fcd7e3b18e25c06501618937937bc83855a0f204a1433d36252183d`](https://explorer-testnet.maroo.io/tx/0xdb9923866fcd7e3b18e25c06501618937937bc83855a0f204a1433d36252183d) |

The conformance test user is linked to a public Anvil test key and received a small amount of testnet-only tOKRW. Anyone can spend it, so never send anything of value to that address.

Passing the conformance suite is not a security audit.

## Separate local conformance check

`pnpm conformance --self-test` runs the suite against its built-in simulated reference server. It does not use Maroo testnet. The result was 26 passed, 0 failed, 0 skipped, which covers levels 1 and 2 locally only.
