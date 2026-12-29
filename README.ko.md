**언어:** [English](./README.md) | 한국어

# mobile-web3

**동의 기반 App2App 양방향 가치 전환(네이티브 OKRW ↔ 앱 포인트·골드), 결정적 정보흐름제어(IFC), A2A 에이전트 위임, MCP 서버, x402 v2 네이티브 결제, 허용목록 기반 보조 화면 제어를 묶은 오픈소스 모노레포 (Apache-2.0)**

> **독립 오픈소스 프로토타입 고지**
> - 본 프로젝트는 **Apache-2.0 라이선스의 독립 오픈소스 프로토타입**입니다. **Maroo(Hashed Open Finance)와 제휴하거나 Maroo의 보증·후원을 받은 프로젝트가 아닙니다.**
> - 샘플 파트너 앱(별빛 퀘스트, 한별 카드)은 모두 **가상 앱(`fictional: true`)**입니다. 실제 앱 포인트·게임 재화와 OKRW 간 전환을 상용화하려면 발행자·파트너 계약, 정산 유동성 구조, 관련 법규 검토가 반드시 필요합니다.

---

## 검증 범위 및 실행 계층 (What Runs Where)

| 계층 | 무엇이 실제로 실행되는가 | 근거 코드 / 테스트 |
| :--- | :--- | :--- |
| **로컬 EVM (Anvil) 실제 실행** | `OkrwConversionPool.sol`(네이티브 OKRW, 18 decimals)을 배포하고 실제 트랜잭션으로 출금(`settle`), 입금 에스크로(`depositInbound` → `releaseInbound` / `refundInbound`)를 실행합니다. `ConversionCoordinator` E2E 통합 테스트와 **x402 v2 네이티브 `transaction-proof` E2E**(HTTP 402 → 온체인 네이티브 전송 → 검증된 재요청 → `PAYMENT-RESPONSE`가 포함된 200)도 포함합니다. Anvil의 공개 개발용 키만 사용합니다. | `contracts/src/OkrwConversionPool.sol`, `contracts/test/OkrwConversionPool.t.sol`(24개 테스트), `packages/web3-settlement/src/__tests__/anvil-e2e.test.ts`, `packages/web3-settlement/src/__tests__/x402-anvil-e2e.test.ts`, `packages/demo/src/__tests__/coordinator-anvil-e2e.test.ts` |
| **라이브 Maroo 테스트넷 읽기 전용 검증** | `https://rpc-testnet.maroo.io`를 읽기 전용으로 조회합니다(`verify-maroo-testnet.ts`). chainId `450815`, block `27073937`에서 확인했습니다(2026-12-30 14:00~16:00 KST 리셋 이전 기준). 네이티브 tOKRW 잔액은 `eth_getBalance`로 조회합니다. `IAgent` 프리컴파일(`0x1000...000A`)로 ERC-8004 IdentityRegistry(`0x8004...0001`)와 ReputationRegistry(`0x8004...0002`)를 찾고 바이트코드(`getCode`)를 확인합니다. **개인 키나 자금이 든 계정은 사용하지 않고 트랜잭션도 보내지 않습니다.** 모든 주소와 체인 ID는 환경변수로 런타임에 설정할 수 있습니다. | `packages/web3-settlement/src/verify-maroo-testnet.ts`, `maroo-viem-adapter.ts` |
| **시뮬레이션 (Simulated)** | 가상 파트너 앱(게임 골드, 카드 포인트, `fictional: true`), 인메모리 원장·에스크로, Maroo 로컬 시뮬레이터, 폰 제어 모의 드라이버(`mock-driver`), stdio MCP 서버의 로컬 시뮬레이션 런타임을 사용합니다. | `packages/app2app/src/sample-apps.ts`, `packages/web3-settlement/src/maroo-local-simulator.ts`, `packages/phone-control/src/mock-driver.ts`, `packages/mcp-server/src/runtime.ts` |

> 이 저장소는 Maroo 테스트넷에 **컨트랙트를 배포하지 않았습니다.** 테스트넷과는 읽기 전용 조회만 합니다.

---

## 핵심 보안·안정성 속성

### 네이티브 OKRW (18 decimals)
- Maroo의 OKRW는 **ERC-20이 아닌 네이티브 코인(가스 토큰)**입니다. 컨트랙트는 `msg.value` / `address.balance` / `call{value:}`로, 오프체인 코드는 `eth_getBalance`로 OKRW를 다룹니다. `balanceOf`/`transfer`는 사용하지 않습니다.
- `IOkrw` 프리컴파일(`0x1000...0001`)은 `getParams` 조회와 권한 있는 `mint` 전용입니다. 잔액이나 전송 경로가 아니며, 이 저장소에서는 PCL 정책의 자산 키로만 참조하며, x402 `asset`으로 쓰지 않습니다.

### x402 v2 네이티브 결제
- `packages/web3-settlement/src/x402-native.ts`는 x402 v2 `exact` 스킴을 `assetTransferMethod: "transaction-proof"`, `paymentFlow: "upfront"`, `bindingMode: "signature"`, ERC-7528 네이티브 자산 주소(`0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`)로 구현합니다(타입·헤더 코덱은 `@x402/core`).
- 퍼실리테이터(`X402NativeFacilitator`)는 스펙의 `/settle` 단계를 순서대로 실행하고 스펙 오류 코드(`invalid_exact_transaction_proof_*`, `duplicate_settlement`, `settlement_pending`)를 씁니다: (1) 구조 검사(스킴, 전송 방식, `paymentFlow: upfront`, `bindingMode` 기본값 signature, `accepted`와 `paymentRequirements`의 소문자 정규형 비교, 요청 바인딩 필드 전부/전무 및 일치, 페이로드는 정확히 `{transactionId, payer, signature}`, `maxTimeoutSeconds`가 광고 값(기본 300)과 같아야 함), (2) **`paymentRequirements`로 만든** JCS 바인딩에 대한 EIP-191 서명 검증(`requestHash`는 `paymentRequirements.extra.requestHash`에서만 가져오며 페이로드 값은 쓰지 않음), 리더가 `getCode`/`readContract`를 제공하면 컨트랙트 지불자에 대해 ERC-1271 `isValidSignature`도 허용, `getChainId`가 있으면 RPC 체인 ID와 `eip155:<id>` 비교, (3) 트랜잭션·영수증(최상위 네이티브 전송, `tx.from == payer`, `tx.to == payTo`, `value >= amount`)과 증명 유효기간 `now <= blockTime + maxTimeoutSeconds + skew`(skew 60초), (4) 확인 깊이 미달이면 아무것도 기록하지 않고 `settlement_pending`, (5) 유효기간 재확인 후 키 `network:transactionId:payTo:payer`를 원자적으로 한 번 삽입. `verify()`는 소비하지 않는 점검용이며 미들웨어는 호출하지 않습니다.
- 소비 저장소: 기본값은 `SqliteConsumptionStore`(`node:sqlite`, `PRIMARY KEY` + `INSERT … ON CONFLICT DO NOTHING`, WAL, `synchronous=FULL`)로, 재시작 후에도 유지되고 같은 호스트의 여러 핸들·프로세스 사이에서 원자적입니다. 경로는 `storePath` 옵션, 없으면 `$X402_CONSUMPTION_DB`, 없으면 `~/.mobile-web3/x402-consumption.sqlite`(저장소 밖, 첫 소비 시점에 생성)입니다. 키는 삭제하지 않으므로 보존 규칙을 만족합니다. `InMemoryConsumptionStore`는 **스펙 비준수**이며 테스트/개발용입니다.
- 클라이언트(`createX402NativeClient`, `fetchWithX402Native`)는 전송 전에 항목을 검증합니다(스킴, 지갑 체인과 `eip155` 네트워크, 네이티브 자산, 금액과 `maxAmountWei` 상한, `payTo`와 선택적 `allowedPayTo`, 전송 방식, 흐름, 바인딩 모드, 요청 바인딩). 항목에 요청 바인딩이 있으면 호출자가 의도한 요청으로 계산한 `requestHash`를 넘겨야 하며(또는 `allowUnverifiedRequestBinding`), 서명 바인딩은 항상 항목의 `extra.requestHash`를 씁니다. `settlement_pending`(또는 `transaction_not_found`)이면 **같은** 페이로드로 `maxRetries`와 `maxTimeoutSeconds` 범위 안에서 재시도하고 두 번째 결제를 보내지 않습니다. `duplicate_settlement`는 종료 상태입니다.
- 테스트: `x402-native.test.ts`(스펙 테스트 벡터: 요청 해시, 바인딩 바이트, EIP-191 해시, 서명, ecrecover / 키 형식 / 재시작 내구성 / 동시 소비 / 만료 경계와 소비 시점 재확인 / max-timeout / 요청 바인딩 / 불일치·흐름·모드·페이로드 코드 / pending 후 성공 / 재전송 없는 클라이언트 재시도 / ERC-1271)와 Anvil E2E(실제 체인, 새 퍼실리테이터로 저장소 재오픈).
- 데모: `pnpm demo:ui`의 `GET /api/x402/quote`는 기본적으로 `EMPTY_CHAIN_READER`를 쓰므로 **402 응답만 제공하고 모든 증명을 거부합니다**(`invalid_exact_transaction_proof_transaction_not_found`). 기본 상태로는 결제가 정산되지 않습니다. 정산하려면 테스트처럼 `createDemoServer(runtime, { x402 })`로 `publicClient`(예: Anvil)나 `facilitator`를 주입해야 합니다. 데모 기본 저장소는 `$X402_CONSUMPTION_DB` 또는 `<OS 임시 폴더>/mobile-web3-demo-x402-consumption.sqlite`이며, 소비가 성공할 때만 생성됩니다.

#### 스펙 준수 현황 (transaction-proof, EVM)
구현됨: `signature` 바인딩 모드, 네이티브 자산(ERC-7528) 최상위 전송, `/settle` 1–6단계와 순서, 스펙 오류 코드, signature 모드 소비 키, 재시작 내구성·원자적 저장소(단일 호스트), 증명 유효기간과 보존(삭제 없음), 확인 깊이 기반 최종성과 `settlement_pending`, ERC-1271(리더가 `getCode` + `readContract` 제공 시, viem `PublicClient`는 제공), 요청 바인딩 필드 검증과 `paymentRequirements.extra.requestHash` 바인딩, 클라이언트 사전 검증과 같은 페이로드 재시도, 스펙 테스트 벡터.

미구현/비준수: `/supported` 엔드포인트 없음(`supportedKind()`가 광고 객체만 반환), `commitment`(EVM 미정의)·`instrument` 모드, ERC-20 전송(Transfer 로그 매칭), 콜 트레이스 기반 내부 네이티브 전송(`internalNativeTransfers: true`는 `invalid_payment_requirements`로 거부), 미들웨어가 실제 HTTP 요청에서 `http:1`/`mcp:1` 요청 해시를 계산·재계산하지 않음(서버가 직접 설정해야 하며 클라이언트는 호출자가 준 해시만 확인), `payment-identifier` 확장, 공유 `payTo`에 대한 다른 결제 방식 배제(이 방식으로만 받는 `payTo` 사용 필요), 여러 호스트 공유 저장소(SQLite는 호스트 단위), 리더에 `getChainId`가 없으면 체인 ID 검사 생략, 방식 스펙에 없는 조건은 코어 코드(`invalid_x402_version`, `unsupported_scheme`, `invalid_payment_requirements`, `invalid_network`) 사용. 따라서 **스펙을 완전히 준수하는 구현은 아닙니다**.

### 차익거래 방지
- 인바운드 보너스(별빛 퀘스트 GOLD +10%, 한별 카드 POINT +5%)는 전환 가능 잔액(`available`)과 분리된 **비전환 `bonus` 잔액**에 적립됩니다. 앱 내 소비(`spendInApp`) 시 `bonus`가 먼저 차감되고, `bonus`는 아웃바운드로 전환할 수 없습니다.
- 기본 왕복 환율이 1.0을 넘는 설정은 앱 생성·코디네이터 등록 시점에 거부됩니다. 랜덤 단일 앱/교차 앱 왕복 240회를 돌리는 속성 테스트로 OKRW 이득이나 풀 고갈이 없음을 확인합니다(`arbitrage.test.ts`).
- 샘플 환율: 별빛 퀘스트는 인바운드 `1 OKRW → 100 GOLD (+10 보너스)`, 아웃바운드 `100 GOLD → 1 OKRW`입니다. 한별 카드는 인바운드 `1 OKRW → 1 POINT (+0.05 보너스)`, 아웃바운드 `1 POINT → 1 OKRW`입니다.

### 정산 안정성 (`ConversionCoordinator`)
- 같은 `idempotencyKey`로 동시에 들어온 요청은 한 번만 실행됩니다. 같은 키에 다른 파라미터가 오면 충돌로 거부합니다.
- 견적을 다른 키로 재사용하거나 만료된 견적을 쓰면 차단합니다.
- 동의(Ed25519 1회용 승인)는 **정확한 견적 내용**에 바인딩되며, 내용이 바뀌면 거부됩니다.
- 결과가 불명확할 때(타임아웃, 응답 유실 등)는 **해제(`release`)나 환불을 맹목적으로 하지 않습니다.** `pending_reconciliation` 상태로 남기고, 상태 조회(`getOutboundSettlementStatus` / `getInboundEscrowStatus` / `getCreditStatus`)를 기준으로 `reconcileOutbound` / `reconcileInbound`가 확정합니다.

### A2A 보안
- 실제 `@a2a-js/sdk` JSON-RPC 전송을 사용합니다. Agent Card는 `/.well-known/agent-card.json`에서 제공합니다. A2A v1.0 메서드(`SendMessage`, `GetTask`, `CancelTask`, `A2A-Version: 1.0` 헤더)와 v0.3 메서드(`message/send`, `tasks/get`, `tasks/cancel`)를 모두 지원합니다.
- 요청은 Ed25519 서명 봉투로 감쌉니다. `SendMessage`에서는 메시지 data part(`mobileWeb3Envelope`)에, `GetTask`/`CancelTask`에서는 `x-mobile-web3-envelope` 헤더에 담깁니다. `ReplayGuard`로 nonce와 타임스탬프를 검사하고, 작업 소유권을 확인합니다.
- 건당 한도와 시간 창 누적 한도(`window-limit-exceeded`)를 함께 적용해 쪼개기 요청을 막습니다. 에이전트가 스스로 승인하는 경우는 `self-approval-forbidden`으로 차단합니다.

### MCP 통합 (두 부분)
1. **`@mobile-web3/mcp-server`**: `@modelcontextprotocol/sdk`로 만든 MCP 서버입니다. 도구 `list_apps`, `get_balance`, `get_outbound_quote`, `get_inbound_quote`, `request_outbound_conversion`, `request_inbound_conversion`, `reconcile_conversion`과 리소스 `mobile-web3://apps`를 제공합니다. 소유자가 발급한 Ed25519 1회용 승인, 건당·시간 창 한도를 그대로 적용하고, 서버는 소유자의 **공개 키**만 받으므로 스스로 승인할 수 없습니다. 실제 MCP `Client`와 `InMemoryTransport`로 테스트합니다.
2. **`@mobile-web3/phone-control`**: `MobileMcpDriver`(`@mobilenext/mobile-mcp` 기반)와 `AllowlistedDeviceDriver`가 드라이버 경계에서 **기본 거부 허용목록**(허용 앱·화면·요소·동작, 좌표 탭은 기본 비활성 `allowCoordinateTap: false`)을 강제합니다. 잠금 화면 감지는 Fail-Closed입니다. 요소 목록을 읽을 수 있고 비어 있지 않으며 잠금 화면 표시가 없을 때만 잠금 해제로 보고, 조회 오류도 잠금으로 처리합니다(`screenLocked: false` 하드코딩 없음). 가치 이동·우회 키워드 검사(`DENY_SCREEN_CONTROL_VALUE_TRANSFER` 등)는 보조 방어층입니다.

---

## 실행 방법

사전 요구 사항: **Node.js 22+**, **pnpm 10+**, **Foundry**(`forge`, `anvil`)

```bash
pnpm install

# 1) 컨트랙트 빌드·테스트 (Anvil E2E가 contracts/out 아티팩트를 사용하므로 먼저 실행)
cd contracts && forge build && forge test -vv && cd ..   # 24개 테스트
# 또는: pnpm test:contracts

# 2) TypeScript 빌드·테스트 (anvil이 PATH 또는 ~/.foundry/bin에 있으면 Anvil E2E 포함)
pnpm build
pnpm test

# 3) Maroo 테스트넷 읽기 전용 검증 (키 불필요, 트랜잭션 없음)
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
# 리셋 이후: MAROO_RPC_URL=... MAROO_CHAIN_ID=... npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts

# 4) CLI E2E 데모
pnpm demo

# 5) 모바일 친화 웹 데모 UI (http://127.0.0.1:3402, PORT로 변경 가능)
pnpm demo:ui
#    기본은 한국어이며, http://127.0.0.1:3402/?lang=en 으로 영어 UI를 볼 수 있습니다(상단 KO | EN 전환).

# 6) MCP 서버 (stdio, pnpm build 이후, 로컬 시뮬레이션·가상 앱)
node packages/mcp-server/dist/cli.js
```

`contracts/out` 아티팩트가 없으면 Anvil E2E 테스트는 건너뜁니다(skip).

### 환경변수 (하드코딩 없음)
```bash
export MAROO_RPC_URL="https://rpc-testnet.maroo.io"   # 기본값
export MAROO_CHAIN_ID="..."                           # 미설정 시 RPC에서 조회
export MAROO_OKRW_ADDRESS="0x..."                     # IOkrw 프리컴파일 (ERC-20 아님)
export MAROO_AGENT_PRECOMPILE_ADDRESS="0x..."         # IAgent 프리컴파일
export MAROO_IDENTITY_REGISTRY_ADDRESS="0x..."
export MAROO_REPUTATION_REGISTRY_ADDRESS="0x..."
export MAROO_NATIVE_SYMBOL="tOKRW"
# 설정 모듈(config.ts)이 추가로 읽는 값
export MAROO_NETWORK_NAME="..."
export MAROO_PCL_ADDRESS="0x..."
export MAROO_CONVERSION_POOL_ADDRESS="0x..."
export MAROO_ESCROW_ADDRESS="0x..."
```
`verify-maroo-testnet.ts`는 이 중 `MAROO_RPC_URL`, `MAROO_CHAIN_ID`, `MAROO_OKRW_ADDRESS`, 레지스트리 주소, `MAROO_NATIVE_SYMBOL`만 읽습니다.

---

## 남은 한계 및 향후 과제 (Limitations)

- **Maroo 테스트넷 리셋 대응**: 2026-12-30 14:00~16:00 KST 리셋 뒤에는 새 체인 ID와 주소를 반영하고 읽기 전용 검증을 다시 실행해야 합니다. 리셋된 테스트넷에 `OkrwConversionPool`을 실제로 배포하는 작업도 아직 하지 않았습니다.
- **실제 파트너 앱 연동**: 지금은 가상 앱과 인메모리 원장·코디네이터 상태를 사용합니다(x402 소비 저장소는 SQLite 영속이지만 단일 호스트용). 실제 파트너 앱 SDK, 영속 저장소(DB, 분산 락), `payTo`별 공유 소비 저장소가 필요합니다.
- **규제 검토**: 게임 재화 환전(게임산업진흥법), 선불전자지급수단(전자금융거래법), 가상자산이용자보호법 등 국내 규제를 검토해야 합니다.
- **MCP CLI는 외부 서명자 필요**: stdio 서버는 소유자 공개 키만 가지므로, 전환을 끝내려면 서버 밖의 소유자 측 서명자가 견적의 `consentPayload`에 서명해야 합니다.
- **mobile-mcp 실기기 미검증**: `MobileMcpDriver`는 주입한 클라이언트로 테스트했고, 실제 기기에서는 아직 검증하지 않았습니다.

---

## 문서 및 라이선스

- 아키텍처: [`docs/architecture.md`](./docs/architecture.md)
- 제3자 오픈소스 고지: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)
- 라이선스: [Apache License 2.0](./LICENSE)
