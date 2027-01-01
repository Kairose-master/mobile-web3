**言語:** [English](./README.md) | [한국어](./README.ko.md) | [简体中文](./README.zh.md) | 日本語

# mobile-web3

> **AI エージェントはリクエストのみ。承認はオーナーだけ。** オーナー承認による価値移転のためのオープンソース App2App SDK とプロトコル、さらに単独でも使える x402 v2 ネイティブコイン決済。

`mobile-web3` はオープンソースの TypeScript SDK であり、`mobile-web3-app2app/v1` プロトコルのリファレンス実装です。答えたい問いは一つです。AI エージェントは価値移転をリクエストできるが、実行はオーナーが署名した 1 回限り・見積もりに拘束される [EIP-712](./docs/spec/v1/SPEC.md#5-eip-712-typed-data-and-domain-separation) 承認があるときだけ行われる、その仕組みをどう作るか。エージェントはオーナーの鍵を持てず、署名済みの条件を変更できず、承認を再利用することもできません。同じリポジトリには、任意の EVM チェーンで単独に動作する [x402 v2 ネイティブコイン決済](#x402-v2-ネイティブコイン決済)も含まれています。

**コアと同梱のリファレンス実装**

- **再利用できるコア。** リクエスト → 見積もり → オーナー承認 → 決済 → レシートの流れ、独立した [v1 仕様](./docs/spec/v1/SPEC.md)（[OpenAPI](./docs/spec/v1/openapi.yaml)、[JSON Schema](./docs/spec/v1/schemas/)）、[`policy-ifc`](./packages/policy-ifc/README.md) の承認・ポリシーエンジン、トランスポートバインディング（MCP、A2A、[MeshKit](./examples/meshkit/)）は特定のアプリに依存しません。別のポイントプログラムは [`PartnerValueApp`](./packages/app2app/README.md) インターフェースで接続でき、決済はメモリ内・ローカル Anvil・Maroo テストネットの実装を持つ差し替え可能な決済インターフェース（`OkrwPoolSettler`）の背後にあります。同じ承認パターンを A2A、AP2、MCP に対応づける検討ドラフトは [docs/spec/extensions](./docs/spec/extensions/README.md) にあります。
- **同梱のリファレンス実装（デフォルトプロファイル）。** このリポジトリで実際に動くコードは、**アプリ内ポイント ↔ OKRW** という一つのプロファイルを端から端まで提供します。OKRW は Maroo の韓国ウォン建てネイティブコインです。[`OkrwConversionPool`](./contracts/src/OkrwConversionPool.sol) コントラクト、MCP サーバー、A2A バインディング、iOS デモ、テストはすべてこのプロファイルで動作します。KRW/OKRW は流れを端から端まで検証する同梱のリファレンス実装です。
- **現在の範囲。** v1 のメッセージ形式が扱うのはポイント ↔ OKRW のみです。ERC-20 トークンや他のステーブルコインでの決済は未実装で、同梱の x402 フローもネイティブコイン専用です。他の資産はこのバージョンのスイッチではなく、このパターンの上に載せる新しいプロファイルになります。[現時点での制約](#現時点での制約)を参照してください。

これは架空のパートナーアプリを使った独立したプロトタイプで、実資金は扱いません。Maroo とは無関係です。[実行環境](#実行環境)を参照してください。

[![2 つの iOS アプリ：オーナーが 1 件目の交換を拒否し、2 件目を承認すると、承認の再利用は拒否される](./docs/assets/demo-ios.gif)](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-en.mp4)

**[▶ ナレーション付き動画を見る（51 秒）](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-en.mp4)**

<sub>iOS シミュレータ上で動作する 2 つのネイティブアプリです。オーナーは最初のリクエストを拒否し、2 件目は MW3 Wallet で作成した EIP-712 署名で承認します。交換はローカルの Anvil で決済され、同じ承認を再利用すると `NonceAlreadyUsed` で拒否されます。エージェントは LLM ではなくスクリプトで動作します。鍵はデモ用で、実資金は使いません。`pnpm demo:ios` の 1 コマンドで [iOS デモを実行](./examples/ios/)できます。このコマンドは常にローカルの Anvil を使いますが、[LLM エージェント版は Maroo テストネットで決済できます](./examples/ios/README.md#run-on-maroo-testnet)。</sub>

https://github.com/user-attachments/assets/67c790c2-739d-42e3-81fa-7a9a14cc2c5c

## 30 秒でわかる仕組み

```mermaid
flowchart TD
  request["Agent requests a conversion"] --> quote["Partner returns an exact quote"]
  quote --> owner("Owner reviews the quote")
  owner -->|"Signs with EIP-712"| checks("Partner and contract checks")
  owner -->|"Rejects"| rejected["Rejected: nothing signed or paid"]
  checks -->|"All pass"| settled["Settled: pool pays the signed recipient"]
  checks -->|"Changed, reused or expired"| refused["Refused: nothing paid"]
```

### エージェントにできないこと

[このリポジトリの `OkrwConversionPool` 実装](./contracts/src/OkrwConversionPool.sol)で決済されるアウトバウンド交換（ポイントから OKRW への交換）では、以下のことはできません。

- **対象パートナーに登録されたオーナーの有効な EIP-712 承認なしに決済する。** 署名が有効でも、オーナーが未登録であればプールがオンチェーンで拒否します。65 バイトの EOA 署名と、デプロイ済みスマートウォレットの ERC-1271 署名の両方に対応しています。
- **オーナーが署名済みの承認を変更する。** 署名は数量、受取人、有効期限を対象とするため、変更すると無効になります。
- **承認を再利用する。** 各オーナーの各ノンス、および各交換 ID で決済できるのはそれぞれ最大 1 回です。
- **プロトコル経由でオーナーの秘密鍵を取得する。** エージェントが受け取るのは署名そのものだけです。鍵は、エージェントがシェルやファイルアクセスを通じて触れられない場所に保管してください。

パートナーのオーナーを登録できるのは、発行者またはそのパートナーが指定した登録担当者だけです。両者の鍵はコーディネーターの鍵とは別に管理し、コーディネーターの鍵をエージェントに渡さないでください。プールは、オフチェーンのポイント残高を検証せず、`quoteHash` をパートナーの台帳と照合することもありません。ERC-6492 の検証はオフチェーンでのみ行われます。未デプロイの（counterfactual）ウォレットは、ERC-1271 署名を提出する前に決済チェーンへデプロイしてください。[セキュリティモデル](./docs/spec/v1/SECURITY.md#compromised-relayer-or-coordinator)を参照してください。

## 60 秒クイックスタート

Node.js `>= 22.13`（`node:sqlite` 用）と pnpm `>= 10` が必要です。ここではコマンドラインのシミュレーションを実行するため、Foundry は不要です。

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install
pnpm demo:sim
```

Web UI を使うには、`pnpm build && pnpm demo:ui` を実行し、<http://127.0.0.1:3402/?lang=en> を開いてください。

上の iOS デモには別途セットアップが必要で、Apple シリコン搭載の Mac、Xcode、Foundry を使用します。[`examples/ios`](./examples/ios/) を参照してください。

## なぜこの仕組みが必要か

- **リクエストは許可ではありません。** プロンプトインジェクションの影響を受けたり、誤作動したりしたエージェントでも交換はリクエストできますが、オーナーに代わって承認に署名することはできません。
- **各承認は、内容が確定した 1 件の見積もりにだけ有効です。** オーナーは、アプリ、数量、交換レート、受取人、有効期限をひも付ける v1 の EIP-712 `OwnerApproval` に署名します。改変・再利用された承認や期限切れの承認は拒否され、利用上限も適用されます。
- **ユーザーは双方向に交換できます。** ポイントは韓国ウォン建てステーブルコインの OKRW に、OKRW はポイントに交換できます。
- **発行者にとっては払い戻しだけでなく資金流入もあります。** インバウンド交換では、発行者のプールに OKRW が入ります。ボーナスポイントはアプリ内でのみ使えるため、換金できません。

## App2App Protocol v1 の仕様と適合性

App2App Protocol（`mobile-web3-app2app/v1`）は、パートナーアプリ、エージェント、オーナーの間で見積もり、承認、交換、受領証をやり取りする方法を定義します。別のチームもこの SDK なしで実装できます。

| リソース | 内容 |
| :--- | :--- |
| [仕様書](./docs/spec/v1/SPEC.md) | 仕様の規定本文（英語） |
| [韓国語の要約](./docs/spec/v1/SPEC.ko.md) | 韓国語の概要 |
| [OpenAPI](./docs/spec/v1/openapi.yaml) と [JSON スキーマ](./docs/spec/v1/schemas/) | 機械可読な HTTP API とメッセージ形式 |
| [セキュリティ](./docs/spec/v1/SECURITY.md)と[コンプライアンス](./docs/spec/v1/COMPLIANCE.md) | セキュリティモデルと規制上の留意点 |
| [リファレンスのパートナーサーバー](./examples/partner-server/) | パートナー HTTP サーバーの実装例 |

パートナーサーバーを検証するか、テストスイート自体のセルフテストを実行できます。

```bash
pnpm conformance <url>
pnpm conformance -- --self-test
```

**現在の開発段階：プロトタイプ。本番利用には対応していません**

- **決済の実績はローカルチェーンと Maroo テストネットのみです。** 現行プールは [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) で、`e7e1287`（PR #17）から 2027 年 1 月 1 日（KST）に Maroo テストネットへデプロイされ、ソースコードの検証も済んでいます。このプールでは、インバウンドのエスクローを支払者と交換 ID の組み合わせで区別します。このプールで記録されたトランザクションは次のとおりです。[登録済みオーナーの決済成功（ブロック 125400）](https://explorer-testnet.maroo.io/tx/0x9cc133e3893c7b1a8a8da54662d5e6fc4d3e41360dcbc7fa4dac63fa8f9dbfbd)、[再利用の拒否（`NonceAlreadyUsed`）（ブロック 125402）](https://explorer-testnet.maroo.io/tx/0x7a42f9f27e5907c015f044889ecabe5785811052ee8a9cc26028352870b3acba)、[未登録オーナーの拒否（`OwnerNotRegistered`）（ブロック 125487）](https://explorer-testnet.maroo.io/tx/0x87078c158563427232fdd3af8b3bcf1d03d78cde936a70a9e2d4b004127c7032)、[支払者でもコーディネーターでもないアカウントからの入金拒否（`NotPayerOrCoordinator`）（ブロック 125489）](https://explorer-testnet.maroo.io/tx/0x0ebe195a865fd2457d6aa655c5dcf047a5b006649a0752127e972a111f43a26c)、[正常な入金（ブロック 125492）](https://explorer-testnet.maroo.io/tx/0x91ed95e2d79e1ed2e457de59d85283e9af9b079576c420dabef21fc411f1321f)、[エスクローの解放（ブロック 125494）](https://explorer-testnet.maroo.io/tx/0xbfbf1e699c2523b466e227483c0ad899c8730b7584b4b4b23a05fdea51a6325e)、[2 回目の入金（ブロック 125496）](https://explorer-testnet.maroo.io/tx/0x6b0a17656926ed573a46d4e4e005c05dc5ba54054c149b761f8f3ec6bd042227)、[返金（ブロック 125499）](https://explorer-testnet.maroo.io/tx/0x38c24ba0f2773b3a668ab52f63da3f172e5468947ed9709bef8aa5d9f5ae5476)、[iOS LLM エージェントデモの決済（ブロック 125662）](https://explorer-testnet.maroo.io/tx/0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e)、[iOS デモでの再利用拒否（ブロック 125683）](https://explorer-testnet.maroo.io/tx/0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958)。現行プールに置き換えられた修正前のプール [`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd) は、オーナーレジストリと ERC-1271 に対応していますが、インバウンドのエスクローを交換 ID のみで区別していました。さらに以前のプール [`0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) でも、2026 年 12 月 31 日にスクリプトのみによる再実行が成功しています（[トランザクション `0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b)、ブロック 74632）。このスクリプトは iOS アプリを実行していません。レベル 1 の適合性テストと、メンテナーが確認した 2 つの iOS アプリ間での決済（[トランザクション `0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d)、ブロック 22394）は過去の実績です。いずれも署名なしの `settle` を備えた、廃止済みの[旧コントラクト](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732)で実行され、現行プールでは再実施されていません。[デプロイ記録](./docs/deployments/maroo-testnet.md)を参照してください。
- **2 つの iOS デモは、デフォルトで使うネットワークが異なります。** `pnpm demo:ios` は常にローカルの Anvil を使います。LLM エージェント版 iOS アプリ用のサーバーである `pnpm demo:llm-agent` は、`--network anvil` を指定しない限り Maroo テストネットを使います。Maroo ではさらに、`MW3_WALLET_NETWORK=maroo` を指定してビルドした MW3 Wallet、コーディネーターの鍵、プール内の十分な tOKRW が必要です。[Maroo テストネットでの実行](./examples/ios/README.md#run-on-maroo-testnet)を参照してください。
- **オーナー承認の形式は 1 種類です。** SDK、MCP サーバー、A2A バインディングは v1 の EIP-712 `OwnerApproval` エンベロープを使い、旧形式の Ed25519 によるオーナー承認は拒否します。Ed25519 は引き続きパートナーの受領証署名や A2A/MeshKit の通信に使われますが、オーナー承認には使われません。[パッケージ対応表](./docs/architecture.md#12-app2app-protocol-v1-mapping)を参照してください。
- **x402 v2 はデモです。** ネイティブ決済フローはオーナー承認とは別で、x402 の仕様をすべて実装しているわけではありません。
- **ERC-8004 はオプションです。** [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) は Ethereum 標準のドラフトで、このプロトコルは依存していません。
- **外部監査は受けていません。** プロトコルもコントラクトも外部監査を受けていません。メインネットや実資金では使用しないでください。適合性テストに合格しても、セキュリティ監査を受けたことにはなりません。

## オーナー承認型 MCP サーバー

`mobile-web3-mcp` を使うと、MCP ホストは残高の確認、見積もりの取得、交換のリクエストを行えます。渡すのはオーナーの **EVM アドレス**であり、署名鍵ではありません。オーナーはサーバーの外で `mobile-web3-owner-signer` を使い、見積もりごとに署名します。

1. エージェントが見積もりをリクエストします。
2. オーナーが見積もりの概要を確認し、秘密鍵で署名します。
3. エージェントが署名済みの承認を提出し、サーバーが検証してから交換します。

**[Claude Desktop、Claude Code、Cursor でのセットアップ](./docs/mcp-setup.md)**

この分離が成り立つのは、エージェントが秘密鍵を読み取れない場合だけです。エージェントがシェルやファイルにアクセスできる場合は、鍵と署名ツールを別の OS アカウントまたは別のマシンに置いてください。同梱のサーバーはローカルシミュレーションで、残高はメモリ上に保持されます。

## x402 v2 ネイティブコイン決済

x402 v2 の `exact` スキームと `transaction-proof` 送金方式を使い、HTTP リソースの利用料を EVM チェーンのネイティブガスコインで請求できます。資産には [ERC-7528](https://eips.ethereum.org/EIPS/eip-7528) のネイティブ資産用アドレスを指定します。

```bash
pnpm demo:x402-anvil   # requires Foundry (Anvil)
```

デモはローカルチェーンで動作します。`402` → ネイティブコインの送金 → `200` → 同じ証明を再提出すると `duplicate_settlement` で拒否されます。

x402 決済はオーナー承認を**経由しません**。クライアントは渡されたウォレットから支払うため、エージェントに使わせる場合は `maxAmountWei` と `allowedPayTo` を設定してください。

### 仕様への適合状況（transaction-proof、EVM）

この実装は仕様に完全には**適合していません**。

**実装済み**

- トップレベルのネイティブ送金に対する `signature` バインディングモード（EIP-191 署名を使用）。チェーンリーダーが `getCode` と `readContract` を提供する場合は ERC-1271 にも対応します。
- `/settle` で仕様どおりの順序で行う検証、仕様で定められたエラーコード、証明の有効期間の上限、必要な承認数に達するまで返す `settlement_pending`。
- 単一ホスト上で再起動後もデータを保持する、アトミックな SQLite ストアによる支払いの二重利用防止。`InMemoryConsumptionStore` は仕様非準拠で、テスト専用です。
- 支払い前のクライアント側の確認と、同じ支払いを使うリトライ。

**未実装**

- `/supported` エンドポイント。利用できるのは `supportedKind()` のみです。
- `commitment`（EVM では未定義）と `instrument` のバインディングモード。
- ERC-20 の送金と、コントラクト内部で実行されるネイティブ送金。
- 実際のリクエストからの `http:1` または `mcp:1` リクエストハッシュの計算。ハッシュはサーバーが設定する必要があり、クライアントが検証するのは呼び出し元から渡されたハッシュだけです。
- `payment-identifier` 拡張。
- `payTo` を共有する別の支払い方式の排除。この方式でのみ受け取るアドレスを使ってください。
- 複数のホストで支払いの使用済み状態を共有するストア。

チェーンリーダーに `getChainId` がない場合、チェーン ID の確認は省略されます。送金方式の仕様に記載されていない条件には、x402 コアのエラーコードを使います。`pnpm demo:ui` ではデフォルトで x402 エンドポイントがチェーンに接続されないため、`402` チャレンジは返しますが、証明はすべて拒否します。

## 独自のパートナーアプリを作る

別のポイントプログラムを接続するには `PartnerValueApp` を実装します。[カスタムパートナーアプリの例](./examples/custom-partner-app/)には、実際に動く小規模なアプリと再利用できる適合性チェックが含まれています。

このバージョンは `fictional: true` とマークされたアプリのみを受け付けるため、本番用のパートナーは登録できません。

[ユースケース例](./examples/use-cases/)：承認に関する 8 つのシナリオを通じて、v1 で対応できることと、拡張が必要なことを示します。

[MeshKit の例](./examples/meshkit/)：이재규 教授（Q00）の [MeshKit](https://github.com/Q00/meshkit) を使い、パートナーサーバーの前段でアプリ間の MCP 呼び出しと受領証に署名します。交換を許可できるのはオーナーの署名だけです。`--maroo` を指定すると Maroo テストネットで決済されます。[`examples/meshkit/ios`](./examples/meshkit/ios/) は MeshKit の Swift SDK を使う Swift クライアントです。

## パッケージとアーキテクチャ

| パッケージ | 用途 |
| :--- | :--- |
| [`app2app`](./packages/app2app/README.md) | パートナーアプリのインターフェース、交換コーディネーター、署名付き受領証 |
| [`policy-ifc`](./packages/policy-ifc/README.md) | オーナー承認、利用上限、モデルに渡す前の機密データのフィルタリング |
| [`mcp-server`](./packages/mcp-server/README.md) | MCP サーバーとオーナー用署名ツール |
| [`web3-settlement`](./packages/web3-settlement/README.md) | OKRW 決済と x402 決済 |
| [`shared`](./packages/shared/README.md) | 共通の型とハッシュ処理 |
| [`demo`](./packages/demo/README.md) | コマンドラインと Web のデモ |
| [`a2a`](./packages/a2a/README.md) | 補助機能：署名付きのエージェント間リクエスト |
| [`phone-control`](./packages/phone-control/README.md) | 補助機能：許可リストに基づく画面操作。資産やポイントの移動は拒否 |

プールとエスクローのコントラクトは [`contracts/`](./contracts/) にあります。Maroo の OKRW は小数点以下 18 桁のネイティブガスコインであり、ERC-20 トークンではありません。

アーキテクチャガイドは[英語](./docs/architecture.md)と[韓国語](./docs/architecture.ko.md)で読めます。

## 実行環境

| 環境 | 動作する機能 |
| :--- | :--- |
| **ローカルシミュレーション** | パートナーアプリ、残高、同梱の MCP サーバー、コマンドラインデモ。すべてメモリ上で動作 |
| **ローカルの Anvil** | オンチェーンのプール決済、エスクロー、x402 のエンドツーエンドフロー、スクリプトで動作する [iOS デモ](./examples/ios/)（`pnpm demo:ios`）。Anvil が公開している開発用の鍵と、iOS ウォレットで生成したデモ用のオーナー鍵を使用 |
| **Maroo テストネット** | [`OkrwConversionPool`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) は `e7e1287` から 2027 年 1 月 1 日（KST）にデプロイされ、ソースコードも検証済み。オーナーが承認した決済、再利用と未登録オーナーの拒否、インバウンドのエスクローの入金・解放・返金を確認。置き換えられた修正前のプール：[`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd)。レベル 1 の適合性テストと 2 つの iOS アプリ間の決済には廃止済みの旧コントラクトを使用（[デプロイ記録](./docs/deployments/maroo-testnet.md)を参照）。ネイティブコイン残高と ERC-8004 レジストリの**読み取り専用**確認は 2026 年 12 月 30 日のリセット前に実施 |
| **端末操作** | デモではモックドライバーを、ドライバーのテストでは注入されたクライアントを使用。**実機では未検証** |

### 現時点での制約

- **独立したプロジェクトです。** この Apache-2.0 のプロトタイプは、**Maroo（Hashed Open Finance）とは関係がなく、同社の推奨や支援も受けていません**。
- **パートナーは架空です。** Hanbyeol Card と Starlight Quest は**架空**です（`fictional: true`）。実運用には発行者・パートナーとの契約、流動性の確保、パートナーの SDK が必要です。
- **再起動すると状態が失われます。** 残高、見積もり、承認、コーディネーターの状態はメモリに保持されます。永続化されるのは x402 のストアだけで、それも単一ホストに限られます。本番運用には永続的な共有ストレージと分散ロックが必要です。
- **テストネット専用です。** Maroo へのデプロイ先は、2026 年 12 月 30 日のリセット以降に使われているチェーン ID `4100101` のテストネットです。今後リセットされると、このデプロイは消去されます。それ以前の読み取り専用の確認結果は旧チェーンで得たものであり、現在は当てはまりません。テストネットのパートナーサーバーはインバウンド交換にも取り消しにも対応していません。アドレスとトランザクションは[デプロイ記録](./docs/deployments/maroo-testnet.md)に記載されています。
- **法規制の確認が必要です。** ゲーム内通貨の交換、前払式電子決済、仮想資産の利用者保護などに関する韓国の規制が適用されることがあります。

## 開発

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

`anvil` またはコンパイル済みのコントラクトがなければ、Anvil のテストはスキップされます。

### Maroo テストネット用スクリプト

テストネットへのデプロイ、エンドツーエンド実行、パートナーサーバーのスクリプトは `scripts/maroo-testnet/` にあります（`pnpm maroo:deploy`、`pnpm maroo:e2e`、`pnpm maroo:partner`）。読み取り専用の確認とは異なり、デプロイと決済にはテストネット上で残高のある鍵が必要です。スクリプトはリポジトリ外の `~/.mobile-web3/maroo-testnet.env` から鍵を読み込みます。鍵は絶対にコミットせず、このテストネット専用に作成したものを使ってください。

ネットワークの詳細、フォーセット、記録済みの結果は[デプロイ記録](./docs/deployments/maroo-testnet.md)を参照してください。

<details>
<summary>Maroo の環境変数</summary>

| 変数 | 意味 |
| :--- | :--- |
| `MAROO_RPC_URL` | デフォルトは `https://rpc-testnet.maroo.io` |
| `MAROO_CHAIN_ID` | 未設定の場合、テストネットの確認時に RPC から取得 |
| `MAROO_NETWORK_NAME`, `MAROO_NATIVE_SYMBOL` | ネットワーク名とコインのシンボル（例：`tOKRW`） |
| `MAROO_OKRW_ADDRESS` | `IOkrw` プリコンパイルのアドレス。ERC-20 トークンではない |
| `MAROO_AGENT_PRECOMPILE_ADDRESS` | `IAgent` プリコンパイルのアドレス |
| `MAROO_IDENTITY_REGISTRY_ADDRESS`, `MAROO_REPUTATION_REGISTRY_ADDRESS` | ERC-8004 レジストリのアドレス |
| `MAROO_PCL_ADDRESS`, `MAROO_CONVERSION_POOL_ADDRESS`, `MAROO_ESCROW_ADDRESS` | PCL、プール、エスクローのアドレス |

</details>

## コントリビューションとセキュリティ

- [コントリビューションガイド](./CONTRIBUTING.md)
- [セキュリティポリシー](./SECURITY.md)
- [変更履歴](./CHANGELOG.md)
- [サードパーティーに関する通知](./THIRD_PARTY_NOTICES.md)
- [Apache License 2.0](./LICENSE)
