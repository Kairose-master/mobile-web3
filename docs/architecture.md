# mobile-web3 아키텍처 (Architecture)

> **독립 오픈소스 프로토타입 고지**: `mobile-web3`는 Apache-2.0 독립 오픈소스 프로젝트이며 Maroo(Hashed Open Finance)와 제휴하거나 보증받지 않았습니다. 샘플 파트너 앱은 모두 가상 앱(`fictional: true`)입니다.

---

## 1. 설계 원칙

1. **구조화 App2App 우선**: 파트너 앱은 `manifest`, `getBalance`, `quote`, `hold`, `commit`, `release`, `credit`, `spendInApp`, 상태 조회(`getCreditStatus`) 인터페이스를 노출합니다. 모든 가치 이동은 `idempotencyKey`에 묶입니다.
2. **모델 투입 전 결정적 IFC와 1회용 승인**: 민감 데이터는 LLM에 들어가기 전에 차단·마스킹합니다. 가치 이동에는 정확한 견적 내용에 바인딩된 Ed25519 1회용 승인 토큰이 필요하며, 문제가 있으면 Fail-Closed로 거부합니다.
3. **화면 제어는 보조 수단**: `@mobilenext/mobile-mcp` 경로에서는 가치 이동을 `DENY_SCREEN_CONTROL_VALUE_TRANSFER`로 차단합니다.
4. **범용 프로토콜은 공식 OSS 재사용**: `@a2a-js/sdk`, `@maroo-chain/viem`, `viem`, `@x402/core`, `@mobilenext/mobile-mcp`를 사용합니다.

---

## 2. 모노레포 구조

| 경로 | 역할 | 재사용 OSS | 실행 계층 |
| :--- | :--- | :--- | :--- |
| `packages/shared` | 공유 타입, 정규화 JSON, SHA-256 | `node:crypto` | — |
| `packages/policy-ifc` | 사전 IFC 필터, Ed25519 1회용 승인, 정책 엔진 | `node:crypto` | 로컬 |
| `packages/app2app` | Value Interface, 가상 앱 2종, `ConversionCoordinator`(멱등성·조정), 서명 영수증 | — | 시뮬레이션 |
| `packages/a2a` | Agent Card, `@a2a-js/sdk` JSON-RPC 서버·클라이언트, 서명 봉투, ReplayGuard, 한도 | `@a2a-js/sdk` | 로컬 HTTP |
| `packages/web3-settlement` | Maroo 로컬 시뮬레이터, `MarooViemAdapter`, 풀 컨트랙트 클라이언트, x402, 테스트넷 읽기 전용 검증 | `@maroo-chain/viem`, `viem`, `@x402/core` | 시뮬레이션 / Anvil / 테스트넷 읽기 전용 |
| `contracts/` | `OkrwConversionPool.sol`(네이티브 OKRW 풀 + 입금 에스크로) | — (forge-std 미사용, 치트코드 인터페이스를 테스트 안에 정의) | Anvil |
| `packages/phone-control` | `MobileMcpDriver`, `MockPhoneDriver`, OpenAI 호환 모델 백엔드, 가치 이동 차단 | `@mobilenext/mobile-mcp`, `@modelcontextprotocol/sdk` | 모의 / 실제 기기(선택) |
| `packages/demo` | CLI 데모(`pnpm demo`), 웹 UI(`pnpm demo:ui`, 포트 3402) | `node:http` | 시뮬레이션 |

---

## 3. 네이티브 OKRW (18 decimals)

```
Maroo OKRW = 네이티브 가스 코인 (ERC-20 아님), 1 OKRW = 10^18 wei
  온체인 : msg.value / address(this).balance / call{value:}
  오프체인: eth_getBalance (MarooViemAdapter.getNativeBalance)
  IOkrw 프리컴파일 0x1000...0001 : getParams() / 권한 있는 mint() 전용 (잔액·전송 경로 아님)
  IAgent 프리컴파일 0x1000...000A : getParams() -> ERC-8004 레지스트리 주소
```

모든 주소와 체인 ID는 `MAROO_*` 환경변수로 덮어쓸 수 있습니다. `verify-maroo-testnet.ts`는 `MAROO_CHAIN_ID`가 없으면 RPC에서 체인 ID를 조회합니다.

---

## 4. `OkrwConversionPool.sol` 에스크로 수명주기

```
역할: issuer(불변) = fund / withdraw / setCoordinator / setMaxPerTx / setPaused
      coordinator  = settle / releaseInbound / refundInbound
가용 유동성 = address(this).balance - totalEscrowed   (에스크로 금액은 출금·정산에 쓸 수 없음)

[출금 / Outbound]  settle(conversionId, recipient, amount)
   검사: 미정지, amount ≤ maxPerTx, conversionId 미사용, amount ≤ 가용 유동성
   → outboundSettlements[id] 기록 → 네이티브 OKRW 전송        (getOutboundStatus로 조회)

[입금 / Inbound]  depositInbound(conversionId, payer){value}
                       │  state: None → Escrowed, totalEscrowed += value
          ┌────────────┴─────────────┐
   releaseInbound(id)          refundInbound(id)
   Escrowed → Released         Escrowed → Refunded
   (풀 유동성으로 편입)          (payer에게 전액 반환)
                                         (getInboundEscrow로 조회)
```

모든 상태 변경 함수에는 재진입 방지(`nonReentrant`)가 걸려 있고, 상태를 먼저 기록한 뒤 전송합니다. 같은 `conversionId`를 다시 쓰면 `DuplicateConversion`, 잘못된 상태에서 전이를 시도하면 `InvalidEscrowState`로 되돌립니다.

---

## 5. 전환 가능 잔액과 비전환 보너스

```
ValueBalance = { available (전환 가능), bonus (비전환 프로모션), held (아웃바운드 hold 중) }

인바운드 credit : available += base,  bonus += base × inboundBonusBps / 10000
spendInApp      : bonus에서 먼저 차감 → 부족분은 available에서 차감
아웃바운드 hold : available만 사용 (bonus는 hold/전환 불가)
```

기본 왕복 환율(인바운드 × 아웃바운드)이 1.0을 넘는 설정은 앱 생성과 `ConversionCoordinator` 등록 시 거부합니다. 240회 랜덤 왕복 속성 테스트로 이를 확인합니다.

---

## 6. `ConversionCoordinator` 상태 머신

### 공통 사전 검사
```
요청(idempotencyKey, quote, consent)
  ├─ 같은 키·같은 파라미터가 진행 중이거나 완료됨 → 같은 결과 반환 (한 번만 실행)
  ├─ 같은 키·다른 파라미터          → 충돌로 거부
  ├─ 다른 키로 같은 견적 재사용      → 거부
  ├─ 견적 만료                      → 거부 (가치 이동 전 실패면 새 키로 재시도 가능)
  └─ 동의 토큰이 정확한 견적 내용과 불일치·재사용·만료 → Fail-Closed 거부
```

### 아웃바운드 (앱 잔액 → OKRW)
```
hold ─▶ settle (풀 → 사용자)
          ├─ 성공                    ─▶ commit ─▶ committed 영수증
          ├─ 확정 실패               ─▶ release ─▶ failed(compensated) 영수증
          └─ 결과 불명(타임아웃 등)   ─▶ getOutboundSettlementStatus 조회
                ├─ settled           ─▶ commit
                ├─ not_found/failed  ─▶ release
                └─ unknown/조회 불가  ─▶ pending_reconciliation (hold 유지, 맹목적 release 금지)
                                          └─ reconcileOutbound(key) 로 나중에 확정
```

### 인바운드 (OKRW → 앱 잔액)
```
depositInbound (에스크로) ─▶ credit (앱 지급)
          ├─ 성공                    ─▶ releaseInbound ─▶ credited 영수증
          ├─ 확정 실패               ─▶ refundInbound  ─▶ failed(compensated) 영수증
          └─ 결과 불명               ─▶ getCreditStatus 조회
                ├─ credited          ─▶ releaseInbound (환불하지 않음)
                ├─ not_found/failed  ─▶ refundInbound
                └─ unknown/조회 불가  ─▶ pending_reconciliation (에스크로 유지, 맹목적 환불 금지)
                                          └─ reconcileInbound(key) 로 나중에 확정
```

결과는 Ed25519 서명 영수증으로 남습니다.

---

## 7. A2A 전송 (`@a2a-js/sdk` JSON-RPC)

```
클라이언트 에이전트                                   ConversionAgent 서버
  GET /.well-known/agent-card.json  ───────────────▶ Agent Card (quote / convert 스킬)
  JSON-RPC  SendMessage  | message/send  ──────────▶ 메시지 data part `mobileWeb3Envelope`
  JSON-RPC  GetTask      | tasks/get     ──────────▶ 헤더 `x-mobile-web3-envelope`
  JSON-RPC  CancelTask   | tasks/cancel  ──────────▶ 헤더 `x-mobile-web3-envelope`
  (A2A-Version: 1.0 헤더가 있으면 v1.0, 없으면 v0.3 메서드)

서버 검사 순서: 봉투 형식·메서드 일치 → 수신자 일치 → Ed25519 서명 → ReplayGuard(nonce+시각)
             → 작업 소유권 → 건당 한도 → 시간 창 누적 한도(window-limit-exceeded)
             → 승인자가 호출 에이전트나 서버 에이전트 자신이면 self-approval-forbidden
             → ConversionCoordinator
```

---

## 8. 실행 계층 요약

- **Anvil(로컬 EVM)**: `OkrwConversionPool` 배포, `settle`, 에스크로 입금·해제·환불, 코디네이터 E2E(`packages/demo/src/__tests__/coordinator-anvil-e2e.test.ts`)를 실제로 실행합니다(`contracts/out` 아티팩트 필요).
- **Maroo 테스트넷(읽기 전용)**: chainId `450815`, block `27073937`(2026-12-30 리셋 이전)에서 `eth_getBalance`, IAgent → ERC-8004 레지스트리 바이트코드를 확인했습니다. 키와 트랜잭션은 쓰지 않았고 배포도 하지 않았습니다.
- **시뮬레이션**: 가상 앱, 인메모리 원장, Maroo 로컬 시뮬레이터, 모의 폰 드라이버를 사용합니다.

## 9. 범위 밖 / 향후 과제

- 리셋된 Maroo 테스트넷에 실제 배포하고 새 체인 ID와 주소를 반영하는 작업
- 실제 파트너 앱 SDK 연동, 영속 저장소와 분산 락
- 로컬 퍼스트 동기화와 사설망 신원(v2 로드맵)
- 국내 규제 검토(게임산업진흥법, 전자금융거래법, 가상자산이용자보호법 등)
