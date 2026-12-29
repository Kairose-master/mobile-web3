# mobile-web3

**동의 기반 App2App 양방향 가치 전환(네이티브 OKRW ↔ 앱 포인트·골드), 결정적 정보흐름제어(IFC), A2A 에이전트 위임, 보조 화면 제어를 묶은 오픈소스 모노레포 (Apache-2.0)**

> **독립 오픈소스 프로토타입 고지**
> - 본 프로젝트는 **Apache-2.0 라이선스의 독립 오픈소스 프로토타입**입니다. **Maroo(Hashed Open Finance)와 제휴하거나 Maroo의 보증·후원을 받은 프로젝트가 아닙니다.**
> - 샘플 파트너 앱(별빛 퀘스트, 한별 카드)은 모두 **가상 앱(`fictional: true`)**입니다. 실제 앱 포인트·게임 재화와 OKRW 간 전환을 상용화하려면 발행자·파트너 계약, 정산 유동성 구조, 관련 법규 검토가 반드시 필요합니다.

---

## 검증 범위 및 실행 계층 (What Runs Where)

| 계층 | 무엇이 실제로 실행되는가 | 근거 코드 / 테스트 |
| :--- | :--- | :--- |
| **로컬 EVM (Anvil) 실제 실행** | `OkrwConversionPool.sol`(네이티브 OKRW, 18 decimals)을 배포하고 실제 트랜잭션으로 출금(`settle`), 입금 에스크로(`depositInbound` → `releaseInbound` / `refundInbound`)를 실행합니다. `ConversionCoordinator` E2E 통합 테스트도 포함합니다. Anvil의 공개 개발용 키만 사용합니다. | `contracts/src/OkrwConversionPool.sol`, `contracts/test/OkrwConversionPool.t.sol`(24개 테스트), `packages/web3-settlement/src/__tests__/anvil-e2e.test.ts`, `packages/demo/src/__tests__/coordinator-anvil-e2e.test.ts` |
| **라이브 Maroo 테스트넷 읽기 전용 검증** | `https://rpc-testnet.maroo.io`를 읽기 전용으로 조회합니다(`verify-maroo-testnet.ts`). chainId `450815`, block `27073937`에서 확인했습니다(2026-12-30 14:00~16:00 KST 리셋 이전 기준). 네이티브 tOKRW 잔액은 `eth_getBalance`로 조회합니다. `IAgent` 프리컴파일(`0x1000...000A`)로 ERC-8004 IdentityRegistry(`0x8004...0001`)와 ReputationRegistry(`0x8004...0002`)를 찾고 바이트코드(`getCode`)를 확인합니다. **개인 키나 자금이 든 계정은 사용하지 않고 트랜잭션도 보내지 않습니다.** 모든 주소와 체인 ID는 환경변수로 런타임에 설정할 수 있습니다. | `packages/web3-settlement/src/verify-maroo-testnet.ts`, `maroo-viem-adapter.ts` |
| **시뮬레이션 (Simulated)** | 가상 파트너 앱(게임 골드, 카드 포인트, `fictional: true`), 인메모리 원장·에스크로, Maroo 로컬 시뮬레이터, 폰 제어 모의 드라이버(`mock-driver`)를 사용합니다. | `packages/app2app/src/sample-apps.ts`, `packages/web3-settlement/src/maroo-local-simulator.ts`, `packages/phone-control/src/mock-driver.ts` |

> 이 저장소는 Maroo 테스트넷에 **컨트랙트를 배포하지 않았습니다.** 테스트넷과는 읽기 전용 조회만 합니다.

---

## 핵심 보안·안정성 속성

### 네이티브 OKRW (18 decimals)
- Maroo의 OKRW는 **ERC-20이 아닌 네이티브 코인(가스 토큰)**입니다. 컨트랙트는 `msg.value` / `address.balance` / `call{value:}`로, 오프체인 코드는 `eth_getBalance`로 OKRW를 다룹니다. `balanceOf`/`transfer`는 사용하지 않습니다.
- `IOkrw` 프리컴파일(`0x1000...0001`)은 `getParams` 조회와 권한 있는 `mint` 전용입니다. 잔액이나 전송 경로가 아니며, 이 저장소에서는 PCL 정책의 자산 키로만 참조합니다.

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

### 보조 화면 제어
- `@mobilenext/mobile-mcp` 기반 화면 제어는 읽기·탐색 보조용입니다. 가치 이동(결제·전환·출금) 시도는 `DENY_SCREEN_CONTROL_VALUE_TRANSFER`로 차단합니다.

---

## 실행 방법

사전 요구 사항: **Node.js 22+**, **pnpm 10+**, **Foundry**(`forge`, `anvil`)

```bash
pnpm install

# 1) 컨트랙트 빌드·테스트 (Anvil E2E가 contracts/out 아티팩트를 사용하므로 먼저 실행)
cd contracts && forge build && forge test -vv && cd ..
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
- **실제 파트너 앱 연동**: 지금은 가상 앱과 인메모리 원장을 사용합니다. 실제 파트너 앱 SDK와 영속 저장소(DB, 분산 락)로 바꿔야 합니다.
- **규제 검토**: 게임 재화 환전(게임산업진흥법), 선불전자지급수단(전자금융거래법), 가상자산이용자보호법 등 국내 규제를 검토해야 합니다.
- **데모 테스트 갱신 필요**: `packages/demo` 테스트 중 2개가 아직 6-decimal OKRW·이전 환율 기준 기대값을 쓰고 있어 실패합니다. 다른 패키지와 컨트랙트 테스트는 통과합니다.

---

## 문서 및 라이선스

- 아키텍처: [`docs/architecture.md`](./docs/architecture.md)
- 제3자 오픈소스 고지: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)
- 라이선스: [Apache License 2.0](./LICENSE)
