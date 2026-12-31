**언어:** [English](./architecture.md) | 한국어

# mobile-web3 아키텍처 (Architecture)

> **독립 오픈소스 프로토타입 고지**: `mobile-web3`는 Apache-2.0 독립 오픈소스 프로젝트이며 Maroo(Hashed Open Finance)와 제휴하거나 보증받지 않았습니다. 샘플 파트너 앱은 모두 가상 앱(`fictional: true`)입니다.

---

## 1. 설계 원칙

1. **구조화 App2App 우선**: 파트너 앱은 `manifest`, `getBalance`, `quote`, `hold`, `commit`, `release`, `credit`, `spendInApp`, 상태 조회(`getCreditStatus`) 인터페이스를 노출합니다. 모든 가치 이동은 `idempotencyKey`에 묶입니다.
2. **모델 투입 전 결정적 IFC와 1회용 승인**: 민감 데이터는 LLM에 들어가기 전에 차단·마스킹합니다. 가치 이동에는 정확한 견적에 바인딩된 v1 EIP-712 소유자 승인이 필요하며, 검증에 실패하면 거부합니다.
3. **화면 제어는 보조 수단**: `@mobilenext/mobile-mcp` 경로는 드라이버 경계의 기본 거부 허용목록과 Fail-Closed 잠금 감지를 거치며, 가치 이동은 `DENY_SCREEN_CONTROL_VALUE_TRANSFER`로 차단합니다.
4. **범용 프로토콜은 공식 OSS 재사용**: `@a2a-js/sdk`, `@maroo-chain/viem`, `viem`, `@x402/core`, `@mobilenext/mobile-mcp`, `@modelcontextprotocol/sdk`를 사용합니다.

---

## 2. 모노레포 구조

| 경로 | 역할 | 재사용 OSS | 실행 계층 |
| :--- | :--- | :--- | :--- |
| `packages/shared` | 공유 타입, 정규화 JSON, SHA-256 | `node:crypto` | — |
| `packages/policy-ifc` | 사전 IFC 필터, EIP-712 1회용 승인, 정책 엔진 | `@mobile-web3/protocol`, `viem` | 로컬 |
| `packages/app2app` | Value Interface, 가상 앱 2종, `ConversionCoordinator`(멱등성·조정), 서명 영수증 | — | 시뮬레이션 |
| `packages/a2a` | Agent Card, `@a2a-js/sdk` JSON-RPC 서버·클라이언트, 서명 봉투, ReplayGuard, 한도 | `@a2a-js/sdk` | 로컬 HTTP |
| `packages/web3-settlement` | Maroo 로컬 시뮬레이터, `MarooViemAdapter`, 풀 컨트랙트 클라이언트, x402(`x402.ts`: 헤더 코덱·ERC-7528 상수, `x402-native.ts`: `transaction-proof` 퍼실리테이터·미들웨어·클라이언트), 테스트넷 읽기 전용 검증 | `@maroo-chain/viem`, `viem`, `@x402/core` | 시뮬레이션 / Anvil / 테스트넷 읽기 전용 |
| `contracts/` | `OkrwConversionPool.sol`(네이티브 OKRW 풀 + 입금 에스크로) | — (forge-std 미사용, 치트코드 인터페이스를 테스트 안에 정의) | Anvil / Maroo 테스트넷 |
| `packages/phone-control` | `MobileMcpDriver`(Fail-Closed 잠금 감지), `allowlist.ts`(`AllowlistedDeviceDriver`, 기본 거부 허용목록), `MockPhoneDriver`, OpenAI 호환 모델 백엔드, 가치 이동 차단 | `@mobilenext/mobile-mcp`, `@modelcontextprotocol/sdk` | 모의 / 실제 기기(선택) |
| `packages/mcp-server` | MCP 서버(도구 7종 + 리소스 `mobile-web3://apps`), stdio CLI(`mobile-web3-mcp`), 로컬 시뮬레이션 런타임 | `@modelcontextprotocol/sdk`, `zod` | 시뮬레이션 (stdio) |
| `packages/demo` | CLI 데모(`pnpm demo`), 웹 UI(`pnpm demo:ui`, 포트 3402) | `node:http` | 시뮬레이션 |

---

## 3. 네이티브 OKRW (18 decimals)

```
Maroo OKRW = 네이티브 가스 코인 (ERC-20 아님), 1 OKRW = 10^18 wei
  온체인 : msg.value / address(this).balance / call{value:}
  오프체인: eth_getBalance (MarooViemAdapter.getNativeBalance)
  IOkrw 프리컴파일 0x0410000000000000000000000000000000001000 : getParams() / 권한 있는 mint() 전용 (잔액·전송 경로 아님)
  IAgent 프리컴파일 0x0410000000000000000000000000000000004000 : getParams() -> ERC-8004 레지스트리 주소
```

모든 주소와 체인 ID는 `MAROO_*` 환경변수로 덮어쓸 수 있습니다. `verify-maroo-testnet.ts`는 `MAROO_CHAIN_ID`가 없으면 RPC에서 체인 ID를 조회합니다.

---

## 4. `OkrwConversionPool.sol` 에스크로 수명주기

```
역할: issuer(불변) = fund / withdraw / setCoordinator / setMaxPerTx / setPaused
      coordinator  = settleOutboundWithOwnerApproval / releaseInbound / refundInbound
가용 유동성 = address(this).balance - totalEscrowed   (에스크로 금액은 출금·정산에 쓸 수 없음)

[출금 / Outbound]  settleOutboundWithOwnerApproval(approval, signature)
   검사: 미정지, 만료 전, 소유자 nonce·conversionId 미사용, amountOut ≤ maxPerTx, amountOut ≤ 가용 유동성,
         approval.owner의 EIP-712 서명
   → outboundSettlements[id] 기록 → 네이티브 OKRW 전송        (getOutboundStatus로 조회)

[입금 / Inbound]  depositInbound(conversionId, payer){value}
                       │  state: None → Escrowed, totalEscrowed += value
          ┌────────────┴─────────────┐
   releaseInbound(payer, id)    refundInbound(payer, id)
   Escrowed → Released         Escrowed → Refunded
   (풀 유동성으로 편입)          (payer에게 전액 반환)
                                         (getInboundEscrow(payer, id)로 조회)
```

아웃바운드 지급에는 항상 `approval.owner`의 EIP-712 서명이 필요하고, 코디네이터만 제출할 수 있습니다. 에이전트는 전환을 요청할 뿐 정산 권한이 없으므로 `approval.agent`를 호출자와 비교하지 않습니다. 컨트랙트는 어떤 소유자가 어떤 계정이나 견적에 속하는지 알지 못하며, 이 확인은 코디네이터를 신뢰합니다.

코디네이터의 v1 승인에 들어가는 전환 ID는 견적에서 파생되지만, 온체인 어댑터는 멱등성 키에서 전환 ID를 파생합니다. 따라서 코디네이터는 받은 승인을 풀에 전달하지 않습니다. `getOwnerApproval`은 같은 전환에 대해 풀의 전환 ID, 체인과 풀 주소, wei 단위 지급액에 맞춰 소유자가 서명한 승인을 반환해야 합니다. 새 지급에 이 승인이 없으면 `OWNER_APPROVAL_REQUIRED`로 실패하며, 서명 없는 정산으로 대체하지 않습니다.

자금을 옮기거나 에스크로 상태를 바꾸는 함수에는 재진입 방지(`nonReentrant`)가 걸려 있고, 상태를 먼저 기록한 뒤 전송합니다. 아웃바운드의 같은 `conversionId`나 인바운드의 같은 `(payer, conversionId)`를 다시 쓰면 `DuplicateConversion`, 잘못된 상태에서 전이를 시도하면 `InvalidEscrowState`로 되돌립니다. 인바운드는 지정된 `payer` 또는 코디네이터만 입금할 수 있으며, 공개 매핑은 `escrows(inboundEscrowKey(payer, conversionId))`로 조회합니다.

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

결과는 Ed25519 서명 영수증으로 남습니다. Ed25519는 파트너 영수증이나 A2A/MeshKit 전송을 검증하는 데 쓰이며 소유자 승인을 대신하지 않습니다.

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
             → 작업 소유권 → 건당 한도 → EIP-712 서명과 소유자·에이전트 확인
             → 시간 창 누적 한도 → 승인 재사용 및 견적 검증 → ConversionCoordinator
```

---

## 8. x402 v2 네이티브 결제 (`x402-native.ts`)

```
클라이언트                         리소스 서버 (createX402NodeMiddleware)
  GET /resource  ───────────────▶ 402 + PAYMENT-REQUIRED
                                   { scheme: exact, network: eip155:<chainId>,
                                     asset: 0xEeee...EEeE (ERC-7528 네이티브),
                                     extra: { assetTransferMethod: transaction-proof,
                                              paymentFlow: upfront, bindingMode: signature } }
  네이티브 OKRW 전송 (tx) ─▶ 체인
  바인딩 {amount, asset, domain, network, payTo, payer, requestHash, transactionId}
    (requestHash = accepted.extra.requestHash 또는 "") → RFC 8785 JCS → EIP-191 서명
  GET /resource + PAYMENT-SIGNATURE ─▶ X402NativeFacilitator.settle(payload, 서버 paymentRequirements)
        1 구조: exact / transaction-proof / upfront / bindingMode / accepted == requirements /
                요청 바인딩 필드 / payload 형식 / maxTimeoutSeconds == 광고 값
        2 서명: requirements로 만든 바인딩에 EIP-191 ecrecover 또는 ERC-1271
        3 트랜잭션: receipt 성공, tx.from = payer, tx.to = payTo, value ≥ amount,
                now ≤ blockTime + maxTimeoutSeconds + 60
        4 최종성: 확인 깊이 미달 → settlement_pending (기록 없음, 클라이언트는 같은 페이로드로 재시도)
        5 소비: 기간 재확인 후 SQLite INSERT … ON CONFLICT DO NOTHING
                키 network:transactionId:payTo:payer (중복 → duplicate_settlement)
  ◀─────────── 200 + PAYMENT-RESPONSE
```

`IOkrw` 프리컴파일은 x402 `asset`으로 쓰지 않습니다. 기본 소비 저장소는 재시작 후에도 유지되는 `SqliteConsumptionStore`(`storePath` → `$X402_CONSUMPTION_DB` → `~/.mobile-web3/x402-consumption.sqlite`, 첫 소비 시 생성, 키 삭제 없음)이며, `InMemoryConsumptionStore`는 스펙 비준수 테스트용입니다. 웹 데모의 `/api/x402/quote`는 기본적으로 트랜잭션을 모르는 `EMPTY_CHAIN_READER`를 써서 402만 제공하고 모든 증명을 거부합니다. 정산하려면 `publicClient` 또는 `facilitator`를 주입해야 합니다.

미구현: `/supported` 엔드포인트, `commitment`/`instrument` 모드, ERC-20, 콜 트레이스 기반 내부 네이티브 전송, 미들웨어의 `http:1`/`mcp:1` 요청 해시 계산, `payment-identifier` 확장, 공유 `payTo`의 다른 결제 방식 배제, 여러 호스트 공유 저장소. 자세한 준수 현황은 README의 "스펙 준수 현황"을 참고하세요.

## 9. MCP 서버 (`packages/mcp-server`)

```
MCP 호스트 ──stdio──▶ createMobileWeb3McpServer
  tools: list_apps, get_balance, get_outbound_quote, get_inbound_quote,
         request_outbound_conversion, request_inbound_conversion, reconcile_conversion
  resource: mobile-web3://apps
  견적 → v1 quote 및 approvalRequest 반환 → (서버 밖) 소유자가 EIP-712로 서명 → approval 제출
  서버는 소유자 EVM 주소만 보유(--owner-address) → 자기 승인 불가 → ConversionCoordinator
```

## 10. 폰 제어 허용목록과 잠금 감지

- `AllowlistedDeviceDriver`는 모든 동작(`tap`, `inputText`, `scroll`, `launchApp`, 읽기)을 `assertAllowed`로 검사하고, 위반 시 `DENY_ALLOWLIST_VIOLATION`으로 거부합니다. 정책에 없는 앱·화면·요소는 거부하고, 좌표 탭(`allowCoordinateTap`)과 미등록 앱 읽기(`allowUnlistedReadOnly`)는 기본 비활성입니다. `STRICT_DENY_ALL_POLICY`는 모든 앱을 거부합니다.
- `MobileMcpDriver`는 `lockStateProbe`(오류 시 잠금으로 간주)나 기본 probe(요소 목록을 읽을 수 없거나 비어 있거나 `LOCK_SCREEN_INDICATORS`가 보이면 잠금)로 `screenLocked`를 정합니다.
- `PhoneAgentController`의 키워드 검사(`DENY_SCREEN_CONTROL_VALUE_TRANSFER`, `DENY_COVERT_OR_PROTECTION_BYPASS`, `DENY_SCREEN_LOCKED`)는 보조 방어층입니다.

---

## 11. 실행 계층 요약

- **Anvil(로컬 EVM)**: `OkrwConversionPool` 배포, 소유자 서명 정산, 에스크로 입금·해제·환불, 코디네이터 E2E(`packages/demo/src/__tests__/coordinator-anvil-e2e.test.ts`), x402 네이티브 E2E(`packages/web3-settlement/src/__tests__/x402-anvil-e2e.test.ts`)를 실제로 실행합니다(`contracts/out` 아티팩트 필요).
- **Maroo 테스트넷**: 체인 ID `4100101`에 [`OkrwConversionPool`](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF)을 배포하고 소스를 검증했습니다. 소유자가 승인한 아웃바운드 정산과 재사용 거부를 실행했습니다. 레벨 1 적합성 검사는 이전 컨트랙트, 즉 구버전(서명 없는 settle 포함, 폐기)에서만 실행했습니다([배포 기록](./deployments/maroo-testnet.md)). 에스크로, 인바운드 전환, x402는 이 테스트넷에서 실행하지 않았습니다. `eth_getBalance`와 IAgent → ERC-8004 레지스트리 바이트코드의 읽기 전용 확인은 2026-12-30 리셋 전에 실행했습니다.
- **시뮬레이션**: 가상 앱, 인메모리 원장, Maroo 로컬 시뮬레이터, 모의 폰 드라이버, MCP 서버 로컬 런타임을 사용합니다.

## 12. 범위 밖 / 향후 과제

- 외부 보안 감사와 메인넷 배포. 현재 배포는 Maroo 테스트넷에만 있으며, 테스트넷이 리셋되면 사라집니다.
- 실제 파트너 앱 SDK 연동, 영속 저장소와 분산 락
- x402 여러 호스트 공유 소비 저장소·`/supported`·요청 해시 계산, mobile-mcp 실기기 검증
- 로컬 퍼스트 동기화와 사설망 신원(v2 로드맵)
- 국내 규제 검토(게임산업진흥법, 전자금융거래법, 가상자산이용자보호법 등)

## 13. App2App Protocol v1 대응 관계

프로토콜 `mobile-web3-app2app/v1`은 세 부분으로 구성됩니다.

- [`docs/spec/v1/`](./spec/v1/SPEC.md): 규범 명세. [한국어 요약](./spec/v1/SPEC.ko.md), [OpenAPI](./spec/v1/openapi.yaml), [JSON Schema](./spec/v1/schemas/)를 함께 제공합니다.
- `@mobile-web3/protocol`: v1 메시지와 규칙을 코드로 옮긴 공유 패키지입니다.
- `@mobile-web3/conformance`: 파트너 HTTP 서버가 명세를 따르는지 검사합니다.

패키지는 v1 소유자 승인 형식을 공유합니다. 아래 표는 다른 인터페이스에서 여전히 차이가 있는 부분을 보여 줍니다.

| 기존 구성 요소 | v1 대응 항목 | 현재 차이 |
| :--- | :--- | :--- |
| `@mobile-web3/shared` | `protocol`의 메시지 타입과 해시 | v1 `OwnerApproval`을 공유하며 다른 내부 타입은 다를 수 있음 |
| `@mobile-web3/app2app` | 견적, 전환 수명주기, 영수증, 파트너 HTTP API | 프로세스 안에서 `PartnerValueApp`을 호출하며 상태와 오류 코드가 다름 |
| `@mobile-web3/mcp-server` | MCP 바인딩 | v1 EIP-712 `approval` 사용. 시뮬레이션 장부와 도구별 오류 코드 사용 |
| `@mobile-web3/a2a` | A2A 바인딩 | Ed25519 전송 봉투 안에 v1 EIP-712 소유자 승인 포함 |
| `@mobile-web3/web3-settlement` | 정산, 선택적 x402 결제 | x402는 소유자 승인과 별개 |
| `OkrwConversionPool.sol` | 온체인 정산과 에스크로 | 아웃바운드 EIP-712 승인은 검증하지만 소유자와 견적의 일치 여부는 코디네이터를 신뢰함. 인바운드 승인은 검증하지 않음 |

수명주기에서 가장 가까운 상태는 다음과 같습니다.

| 기존 단계 | v1 상태 |
| :--- | :--- |
| 아웃바운드 `hold` → `settle` → `commit` | `HELD` → `SETTLING` → `SETTLED` |
| 아웃바운드 `release` | `RELEASED` |
| 인바운드 `depositInbound` → `credit` → `releaseInbound` | `ESCROWED` → `SETTLING` → `SETTLED` |
| 인바운드 `refundInbound` | `REFUNDED` |
| `pending_reconciliation` | 결과가 확정될 때까지 `SETTLING` 유지 |

이름이 비슷해도 뜻이 다른 경우가 있습니다. `releaseInbound`는 전환을 완료하는 단계이고, v1의 `RELEASED`는 hold를 되돌린 상태입니다. `REVERSAL_PENDING`과 `REVERSED`에 해당하는 기능은 아직 코디네이터에 없습니다.
