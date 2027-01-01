[English](./README.md) | [한국어](./README.ko.md) | 简体中文 | [日本語](./README.ja.md)

# mobile-web3

> **AI 智能体只发起请求，只有所有者可以批准。** 开源的 App2App SDK 与协议，用于所有者批准的价值转移，并附带可独立使用的 x402 v2 原生币支付。

`mobile-web3` 是一个开源 TypeScript SDK，也是 `mobile-web3-app2app/v1` 协议的参考实现。它回答一个问题：如何让 AI 智能体只能发起价值转移请求，而转移只有在所有者签署一次性、绑定报价的 [EIP-712](./docs/spec/v1/SPEC.md#5-eip-712-typed-data-and-domain-separation) 批准后才执行？智能体不持有所有者的密钥，不能修改已签署的条件，也不能重复使用批准。同一仓库还包含可在任意 EVM 链上独立使用的 [x402 v2 原生币支付](#x402-v2-原生币支付)。

**核心与随附的参考实现**

- **可复用的核心。** 请求 → 报价 → 所有者批准 → 结算 → 收据的流程、独立的 [v1 规范](./docs/spec/v1/SPEC.md)（[OpenAPI](./docs/spec/v1/openapi.yaml)、[JSON Schema](./docs/spec/v1/schemas/)）、[`policy-ifc`](./packages/policy-ifc/README.md) 的批准与策略引擎，以及传输绑定（MCP、A2A、[MeshKit](./examples/meshkit/)）都不依赖某一个应用。其他积分项目通过 [`PartnerValueApp`](./packages/app2app/README.md) 接口接入，结算位于可替换的结算接口（`OkrwPoolSettler`）之后，提供内存、本地 Anvil 与 Maroo 测试网实现。将该批准模式对应到 A2A、AP2、MCP 的讨论草案见 [docs/spec/extensions](./docs/spec/extensions/README.md)。
- **随附的参考实现（默认配置）。** 本仓库中可运行的代码提供一条端到端配置：**应用内积分 ↔ OKRW**，其中 OKRW 是 Maroo 上以韩元计价的原生币。[`OkrwConversionPool`](./contracts/src/OkrwConversionPool.sol) 合约、MCP 服务器、A2A 绑定、iOS 演示和测试都在这一配置上运行。KRW/OKRW 是完整跑通流程的随附参考实现。
- **当前范围。** v1 消息格式只覆盖积分 ↔ OKRW：尚未实现 ERC-20 代币或其他稳定币的结算，随附的 x402 流程也仅支持原生币。其他资产需要在这一模式之上新增配置，而不是本版本中的一个开关。参见[已知限制](#已知限制)。

这是一个独立原型，使用虚构的合作方应用，不涉及真实资金，与 Maroo 无关联。参见[各环境运行的功能](#各环境运行的功能)。

[![两个 iOS 应用：所有者拒绝一次兑换、批准另一次兑换，重放则被拒绝](./docs/assets/demo-ios.gif)](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-en.mp4)

**[▶ 观看带解说的演示（51 秒）](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-en.mp4)**

<sub>两个原生应用在 iOS 模拟器中运行。所有者拒绝第一个请求，再用 MW3 Wallet 生成的 EIP-712 签名批准第二个请求。兑换在本地 Anvil 上结算，重复使用同一份批准会被拒绝并返回 `NonceAlreadyUsed`。智能体由脚本驱动，并非 LLM；密钥仅供演示，不涉及真实资金。只需一条命令即可[运行 iOS 演示](./examples/ios/)：`pnpm demo:ios`。该命令始终使用本地 Anvil；[LLM 智能体版本可以在 Maroo 测试网上结算](./examples/ios/README.md#run-on-maroo-testnet)。</sub>

https://github.com/user-attachments/assets/67c790c2-739d-42e3-81fa-7a9a14cc2c5c

## 30 秒了解工作原理

```mermaid
flowchart TD
  request["智能体发起兑换请求"] --> quote["合作方返回确切报价"]
  quote --> owner("所有者审核报价")
  owner -->|"使用 EIP-712 签名"| checks("合作方和合约进行校验")
  owner -->|"拒绝"| rejected["已拒绝：未签名，也未付款"]
  checks -->|"全部通过"| settled["已结算：资金池向签名指定的收款人付款"]
  checks -->|"已更改、已使用或已过期"| refused["已拒绝：未付款"]
```

### 智能体绝不能做什么

对于由[本仓库中的 `OkrwConversionPool` 实现](./contracts/src/OkrwConversionPool.sol)结算的出金兑换（积分换成 OKRW）：

- **未经已为该合作方注册的所有者作出有效 EIP-712 批准就进行结算。** 即使签名有效，资金池也会在链上拒绝未注册的所有者。资金池既支持 65 字节的 EOA 签名，也支持已部署智能钱包的 ERC-1271 签名。
- **更改所有者已经签署的批准。** 签名涵盖数额、收款人和到期时间，任何更改都会使其失效。
- **重复使用批准。** 每个所有者 nonce 和每个兑换 ID 最多只能结算一次。
- **通过协议获取所有者的私钥。** 智能体只会收到生成后的签名。请将密钥保存在智能体无法通过 shell 或文件访问权限触及的位置。

只有发行方或合作方指定的注册管理员才能为该合作方注册所有者。请将他们的密钥与协调器密钥分开保管，也不要让智能体接触协调器密钥。资金池不验证链下积分余额，也不会将 `quoteHash` 与合作方账本核对。ERC-6492 仅在链下验证：提交 ERC-1271 签名之前，须先在结算链上部署尚未部署的（counterfactual）钱包。参见[安全模型](./docs/spec/v1/SECURITY.md#compromised-relayer-or-coordinator)。

## 60 秒快速上手

需要 Node.js `>= 22.13`（以使用 `node:sqlite`）和 pnpm `>= 10`。这里运行的是命令行模拟，无需 Foundry。

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install
pnpm demo:sim
```

要使用 Web 界面，请运行 `pnpm build && pnpm demo:ui`，然后打开 <http://127.0.0.1:3402/?lang=en>。

上面的 iOS 演示需单独配置，要求使用搭载 Apple 芯片的 Mac、Xcode 和 Foundry。参见 [`examples/ios`](./examples/ios/)。

## 为什么这样设计

- **请求不等于授权。** 受到提示注入影响或发生故障的智能体可以请求兑换，但无法代所有者签署批准。
- **每份批准仅适用于一份确切报价。** 所有者签署 v1 EIP-712 `OwnerApproval`，将应用、数额、汇率、收款人和到期时间绑定在一起。被更改、已使用或已过期的批准都会被拒绝，支出限额仍然有效。
- **用户既能兑出，也能兑入。** 积分可以换成韩元稳定币 OKRW，OKRW 也可以换成积分。
- **发行方既能兑付，也有资金流入。** 入金兑换会将 OKRW 转入发行方资金池。奖励积分仅限在应用内消费，不能套现。

## App2App 协议 v1 规范与符合性测试

App2App 协议（`mobile-web3-app2app/v1`）定义了合作方应用、智能体和所有者如何交换报价、批准、兑换和回执，让其他团队无需使用本 SDK 也能实现该协议。

| 资源 | 内容 |
| :--- | :--- |
| [规范](./docs/spec/v1/SPEC.md) | 英文规范正文 |
| [韩文摘要](./docs/spec/v1/SPEC.ko.md) | 韩文概述 |
| [OpenAPI](./docs/spec/v1/openapi.yaml) 和 [JSON Schema](./docs/spec/v1/schemas/) | 机器可读的 HTTP API 和消息格式 |
| [安全](./docs/spec/v1/SECURITY.md)和[合规](./docs/spec/v1/COMPLIANCE.md) | 安全模型和监管注意事项 |
| [合作方服务器参考实现](./examples/partner-server/) | 合作方 HTTP 服务器示例 |

可以检查合作方服务器，也可以对测试套件本身运行自检：

```bash
pnpm conformance <url>
pnpm conformance -- --self-test
```

**当前成熟度：原型，尚不能用于生产环境**

- **结算只在本地链和 Maroo 测试网上运行过。** 当前资金池地址为 [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF)，根据 `e7e1287`（PR #17）于 2027-01-01（KST）在 Maroo 测试网部署并验证源代码。该资金池的入站托管按付款人和转换 ID 区分。在该资金池上记录的交易包括：[注册所有者结算成功（区块 125400）](https://explorer-testnet.maroo.io/tx/0x9cc133e3893c7b1a8a8da54662d5e6fc4d3e41360dcbc7fa4dac63fa8f9dbfbd)、[重放被拒（`NonceAlreadyUsed`）（区块 125402）](https://explorer-testnet.maroo.io/tx/0x7a42f9f27e5907c015f044889ecabe5785811052ee8a9cc26028352870b3acba)、[未注册所有者被拒（`OwnerNotRegistered`）（区块 125487）](https://explorer-testnet.maroo.io/tx/0x87078c158563427232fdd3af8b3bcf1d03d78cde936a70a9e2d4b004127c7032)、[非付款人且非协调者的存入被拒（`NotPayerOrCoordinator`）（区块 125489）](https://explorer-testnet.maroo.io/tx/0x0ebe195a865fd2457d6aa655c5dcf047a5b006649a0752127e972a111f43a26c)、[正常存入（区块 125492）](https://explorer-testnet.maroo.io/tx/0x91ed95e2d79e1ed2e457de59d85283e9af9b079576c420dabef21fc411f1321f)、[释放托管资金（区块 125494）](https://explorer-testnet.maroo.io/tx/0xbfbf1e699c2523b466e227483c0ad899c8730b7584b4b4b23a05fdea51a6325e)、[第二次存入（区块 125496）](https://explorer-testnet.maroo.io/tx/0x6b0a17656926ed573a46d4e4e005c05dc5ba54054c149b761f8f3ec6bd042227)、[退款（区块 125499）](https://explorer-testnet.maroo.io/tx/0x38c24ba0f2773b3a668ab52f63da3f172e5468947ed9709bef8aa5d9f5ae5476)、[iOS LLM 代理演示结算（区块 125662）](https://explorer-testnet.maroo.io/tx/0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e)、[iOS 演示重放被拒（区块 125683）](https://explorer-testnet.maroo.io/tx/0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958)。已被取代的修复前资金池 [`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd) 支持所有者注册和 ERC-1271，但入站托管仅按转换 ID 区分。更早的资金池 [`0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) 也在 2026-12-31 通过了一次仅使用脚本的重跑（[交易 `0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b)，区块 74632）；该脚本并未运行 iOS 应用。一级符合性测试和维护者确认的两个 iOS 应用之间的结算（[交易 `0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d)，区块 22394）均为历史记录：它们使用的是已退役的[旧合约](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732)，其中的 `settle` 无需签名。这两项都未在当前资金池上重跑。参见[部署记录](./docs/deployments/maroo-testnet.md)。
- **两个 iOS 演示默认使用不同网络。** `pnpm demo:ios` 始终使用本地 Anvil。LLM 智能体 iOS 应用的服务器 `pnpm demo:llm-agent` 默认使用 Maroo 测试网，除非传入 `--network anvil`。在 Maroo 上运行还需要以 `MW3_WALLET_NETWORK=maroo` 构建的 MW3 Wallet、协调器密钥，以及资金池中足够的 tOKRW；参见[在 Maroo 测试网上运行](./examples/ios/README.md#run-on-maroo-testnet)。
- **所有者批准只有一种格式。** SDK、MCP 服务器和 A2A 绑定使用 v1 EIP-712 `OwnerApproval` 封装格式，拒绝旧版 Ed25519 所有者批准。Ed25519 仍用于合作方回执签名和 A2A/MeshKit 传输，但不用于所有者批准。参见[软件包映射](./docs/architecture.md#12-app2app-protocol-v1-mapping)。
- **x402 v2 仅用于演示。** 原生币支付流程独立于所有者批准，未完整实现 x402 规范。
- **ERC-8004 是可选项。** [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) 是一项以太坊标准草案，协议不依赖它。
- **未经外部审计。** 协议和合约均未经过外部审计。请勿在主网上使用，也不要用于处理真实资金。通过符合性测试不等于通过安全审计。

## 需要所有者批准的 MCP 服务器

`mobile-web3-mcp` 让 MCP 宿主能够查询余额、获取报价和请求兑换。请向它提供所有者的 **EVM 地址**，而非签名密钥。所有者使用 `mobile-web3-owner-signer` 在服务器之外对每份报价签名：

1. 智能体请求报价。
2. 所有者阅读报价摘要，并用私钥签名。
3. 智能体提交已签署的批准，服务器验证后才执行兑换。

**[在 Claude Desktop、Claude Code 或 Cursor 中配置](./docs/mcp-setup.md)**

只有在智能体无法读取私钥时，这种隔离才有效。如果智能体拥有 shell 或文件访问权限，请将密钥和签名工具放在另一个操作系统账户或另一台机器上。随附的服务器仅用于本地模拟，余额保存在内存中。

## x402 v2 原生币支付

使用 x402 v2 的 `exact` 方案和 `transaction-proof` 转账方式，以 EVM 链的原生 Gas 币对 HTTP 资源收费。支付资产用 [ERC-7528](https://eips.ethereum.org/EIPS/eip-7528) 规定的原生币地址表示。

```bash
pnpm demo:x402-anvil   # requires Foundry (Anvil)
```

演示在本地链上运行：`402` → 原生币转账 → `200` → 重复提交同一证明时被拒绝，返回 `duplicate_settlement`。

x402 支付**不经过**所有者批准。客户端会从你提供的钱包付款，因此让智能体使用时，请设置 `maxAmountWei` 和 `allowedPayTo`。

### 规范符合性（transaction-proof，EVM）

此实现**未完全符合**规范。

**已实现**

- 顶层原生币转账的 `signature` 绑定模式，使用 EIP-191 签名。如果链读取器提供 `getCode` 和 `readContract`，也支持 ERC-1271。
- `/settle` 按规范规定的顺序执行检查，使用规范中的错误码，限制证明的有效时长，并在确认数不足时返回 `settlement_pending`。
- 使用原子 SQLite 存储确保每笔付款只能使用一次，单台主机重启后记录仍保留。`InMemoryConsumptionStore` 不符合规范，仅用于测试。
- 客户端在付款前执行检查，重试时复用同一笔付款。

**未实现**

- `/supported` 端点；目前仅提供 `supportedKind()`。
- `commitment`（在 EVM 上未定义）和 `instrument` 绑定模式。
- ERC-20 转账以及合约内部发起的原生币转账。
- 从实际请求计算 `http:1` 或 `mcp:1` 请求哈希。服务器必须设置这些哈希，客户端仅检查调用方提供的哈希。
- `payment-identifier` 扩展。
- 排除使用同一 `payTo` 的其他支付方式。请使用仅通过此方式收款的地址。
- 跨主机共享的支付使用记录存储。

如果链读取器没有 `getChainId`，则跳过链 ID 检查。转账方式规范中未列明的情形使用 x402 核心错误码。在 `pnpm demo:ui` 中，x402 端点默认不连接任何链，因此会返回 `402` 质询并拒绝所有证明。

## 构建自己的合作方应用

实现 `PartnerValueApp` 即可接入其他积分计划。[自定义合作方应用示例](./examples/custom-partner-app/)包含一个可运行的小型应用和可复用的符合性检查。

此版本只接受标记为 `fictional: true` 的应用，因此不能注册生产环境的合作方。

[用例示例](./examples/use-cases/)：八个示例批准场景，展示 v1 支持哪些场景，以及哪些场景需要扩展。

[MeshKit 示例](./examples/meshkit/)：使用 이재규 教授（Q00）的 [MeshKit](https://github.com/Q00/meshkit)，在合作方服务器前提供经签名的应用间 MCP 调用和回执。只有所有者签名才能授权兑换。`--maroo` 会在 Maroo 测试网上结算，[`examples/meshkit/ios`](./examples/meshkit/ios/) 是基于 MeshKit Swift SDK 的 Swift 客户端。

## 软件包与架构

| 软件包 | 用途 |
| :--- | :--- |
| [`app2app`](./packages/app2app/README.md) | 合作方应用接口、兑换协调器、签名回执 |
| [`policy-ifc`](./packages/policy-ifc/README.md) | 所有者批准、支出限额、在私密数据到达模型之前进行过滤 |
| [`mcp-server`](./packages/mcp-server/README.md) | MCP 服务器和所有者签名工具 |
| [`web3-settlement`](./packages/web3-settlement/README.md) | OKRW 结算和 x402 支付 |
| [`shared`](./packages/shared/README.md) | 共享类型和哈希计算 |
| [`demo`](./packages/demo/README.md) | 命令行和 Web 演示 |
| [`a2a`](./packages/a2a/README.md) | 辅助功能：经签名的智能体间请求 |
| [`phone-control`](./packages/phone-control/README.md) | 辅助功能：基于允许列表的屏幕控制，拒绝转移资金或其他有价值的资产 |

资金池和托管合约位于 [`contracts/`](./contracts/)。Maroo 上的 OKRW 是具有 18 位小数精度的原生 Gas 币，不是 ERC-20 代币。

阅读[英文](./docs/architecture.md)或[韩文](./docs/architecture.ko.md)架构指南。

## 各环境运行的功能

| 环境 | 运行的功能 |
| :--- | :--- |
| **本地模拟** | 合作方应用、余额、随附的 MCP 服务器和命令行演示。全部在内存中运行 |
| **本地 Anvil** | 链上资金池结算、托管、x402 端到端流程，以及脚本驱动的 [iOS 演示](./examples/ios/)（`pnpm demo:ios`）。使用 Anvil 公开的开发密钥，以及在 iOS 钱包中生成的演示用所有者密钥 |
| **Maroo 测试网** | [`OkrwConversionPool`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) 根据 `e7e1287` 于 2027-01-01（KST）部署并验证源代码，已确认所有者批准的结算、重放拒绝、未注册所有者拒绝，以及入站托管的存入、释放和退款。已被取代的修复前资金池：[`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd)。一级符合性测试和两个 iOS 应用之间的结算使用了已退役的旧合约；参见[部署记录](./docs/deployments/maroo-testnet.md)。2026-12-30 重置前，曾对原生币余额和 ERC-8004 注册表执行**只读**检查 |
| **手机控制** | 演示使用模拟驱动，驱动测试使用注入的客户端。**未在真机上测试** |

### 已知限制

- **独立项目。** 这个采用 Apache-2.0 许可的原型**与 Maroo（Hashed Open Finance）无关联，也未得到其认可或赞助**。
- **合作方为虚构。** Hanbyeol Card 和 Starlight Quest 均为**虚构**（`fictional: true`）。实际使用需要与发行方和合作方签订协议，并落实流动性安排和合作方 SDK。
- **重启后状态会丢失。** 余额、报价、批准和协调器状态都保存在内存中。只有 x402 存储支持持久化，且仅限单台主机。生产环境需要持久化共享存储和分布式锁。
- **仅限测试网。** Maroo 部署位于链 ID 为 `4100101` 的测试网，该链自 2026-12-30 重置后启用，未来如再次重置，部署将被清除。早先的只读检查结果来自旧链，现已不适用。测试网合作方服务器不支持入金兑换或冲正。地址和交易见[部署记录](./docs/deployments/maroo-testnet.md)。
- **需要开展监管合规审查。** 可能适用韩国有关游戏币兑换、预付电子支付和虚拟资产用户保护等方面的规则。

## 开发

```bash
pnpm build
pnpm test

# Contract tests, and Anvil end-to-end tests (requires Foundry)
cd contracts && forge build && cd ..
pnpm test:contracts
pnpm test

# Maroo testnet read-only check: no keys, no transactions
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
```

如果缺少 `anvil` 或编译后的合约，则跳过 Anvil 测试。

### Maroo 测试网脚本

测试网部署、端到端运行和合作方服务器的脚本位于 `scripts/maroo-testnet/`（`pnpm maroo:deploy`、`pnpm maroo:e2e`、`pnpm maroo:partner`）。与只读检查不同，部署和结算需要持有测试网资金的账户密钥。脚本从仓库之外的 `~/.mobile-web3/maroo-testnet.env` 加载密钥。切勿提交密钥，并且只使用为此测试网专门创建的密钥。

网络详情、水龙头和已记录的结果见[部署记录](./docs/deployments/maroo-testnet.md)。

<details>
<summary>Maroo 环境变量</summary>

| 变量 | 含义 |
| :--- | :--- |
| `MAROO_RPC_URL` | 默认为 `https://rpc-testnet.maroo.io` |
| `MAROO_CHAIN_ID` | 若未设置，测试网检查会从 RPC 读取 |
| `MAROO_NETWORK_NAME`、`MAROO_NATIVE_SYMBOL` | 网络名称和币种符号，例如 `tOKRW` |
| `MAROO_OKRW_ADDRESS` | `IOkrw` 预编译合约，不是 ERC-20 代币 |
| `MAROO_AGENT_PRECOMPILE_ADDRESS` | `IAgent` 预编译合约 |
| `MAROO_IDENTITY_REGISTRY_ADDRESS`、`MAROO_REPUTATION_REGISTRY_ADDRESS` | ERC-8004 注册表 |
| `MAROO_PCL_ADDRESS`、`MAROO_CONVERSION_POOL_ADDRESS`、`MAROO_ESCROW_ADDRESS` | PCL、资金池和托管地址 |

</details>

## 贡献与安全

- [贡献指南](./CONTRIBUTING.md)
- [安全政策](./SECURITY.md)
- [更新日志](./CHANGELOG.md)
- [第三方声明](./THIRD_PARTY_NOTICES.md)
- [Apache 许可证 2.0](./LICENSE)
