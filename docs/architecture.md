# mobile-web3 아키텍처 (Architecture)

> **독립 오픈소스 테스트넷 프로토타입 고지**
> `mobile-web3`는 **독립 오픈소스 프로젝트(Apache-2.0)**이며 Maroo(Hashed Open Finance)의 공식 프로젝트나 제휴물이 아닙니다.
> 본 저장소는 **테스트넷 및 로컬 시뮬레이션 프로토타입**이며, 실제 앱 내 자산(게임 골드·카드 포인트 등)을 원화 스테이블코인(OKRW)으로 전환하려면 **발행자·파트너 앱 간 계약, 자금 정산 구조 합의, 전자금융·가상자산 관련 법규 및 규제 검토**가 필수적으로 선행되어야 합니다.

---

## 1. 핵심 설계 철학 (Distinctive Core)

기존 스마트폰 자동화 에이전트는 화면(UI)을 직접 눌러 모든 작업을 처리하려 하지만, **가치 이동(결제·포인트 전환·출금)**을 화면 자동화에 맡기면 오작동·프롬프트 인젝션·이중 차감·감사 추적 불가 문제가 발생합니다.

`mobile-web3`는 다음 4가지 원칙을 핵심으로 삼습니다.

1. **구조화 App2App 가치 전환 우선 (Structured App2App First)**
   - 동의한 파트너 앱이 표준 인터페이스(`manifest`, `balance`, `quote`, `hold`, `commit`, `release`, `idempotencyKey`)를 노출합니다.
   - 전환 흐름은 **2단계 커밋 + 자동 보상(Compensation)**을 따릅니다:
     `소유자 1회용 동의(앱·금액·환율·수신자 바인딩) → 앱 내 잔액 hold → Maroo 발행자 전환 풀에서 OKRW 정산 → 성공 시 commit + Ed25519 서명 영수증 / 실패 시 자동 release(잔액 복구)`.
2. **모델 투입 전 결정적 정보흐름제어(Deterministic Pre-Model IFC) & 1회용 승인**
   - 민감 정보(`secret`, `health`, `payment`, `credentials`)는 LLM 프롬프트에 들어가기 **전에** 결정적 코드로 차단·마스킹합니다.
   - 결제·발송·삭제는 반드시 내용 해시(앱·금액·환율·수신자)와 만료 시각에 바인딩된 **Ed25519 1회용 승인 토큰**이 필요하며, 재사용(Replay) 시 Fail-Closed로 거부됩니다.
3. **화면 제어(Phone Control)는 보조 수단이며 가치 이동 금지**
   - `@mobilenext/mobile-mcp`(Apache-2.0) 기반 화면 제어는 구조화 API가 없는 앱의 **읽기/탐색 폴백** 전용입니다.
   - 화면 제어 경로에서 결제·전환·출금 요청이 들어오면 `DENY_SCREEN_CONTROL_VALUE_TRANSFER`로 원천 차단합니다. 잠금화면 우회·은밀 실행도 무조건 거부하며 가시적 중단(`emergencyStop`)을 강제합니다.
4. **범용 프로토콜은 검증된 오픈소스 재사용**
   - A2A(`@a2a-js/sdk`), x402(`@x402/core`), Maroo L1(`@maroo-chain/viem`, `@maroo-chain/contracts`), 모바일 제어(`@mobilenext/mobile-mcp`)는 Apache-2.0 공식 SDK를 그대로 사용합니다.

---

## 2. 모노레포 구조 및 책 장(Chapter) 매핑

| 패키지 / 경로 | 핵심 역할 | 재사용 OSS | 책 장 매핑 (`APP to APP 및 Agent Marketplace 아키텍칭`) | v1 구현 상태 |
| :--- | :--- | :--- | :--- | :--- |
| `packages/shared` | 전 모듈 공유 타입·정규화 JSON·SHA-256 | Node `node:crypto` | 장 1, 장 18 | **구현 완료** |
| `packages/policy-ifc` | 결정적 사전 IFC 필터, Ed25519 1회용 승인, Fail-Closed 정책 엔진 | Node `node:crypto` | 장 5, 장 7, 장 8 | **구현 완료** |
| `packages/app2app` | App2App 가치 전환 스펙(`manifest/balance/quote/hold/commit/release`), 가상 샘플 앱 2종(별빛 퀘스트 GOLD·한별 카드 POINT), 전환 오케스트레이터·자동 보상·Ed25519 서명 영수증 | — (고유 핵심) | 장 5, 장 6 | **구현 완료** |
| `packages/a2a` | A2A Agent Card, Ed25519 서명 봉투, 재전송 방지(ReplayGuard), 에이전트 대리 견적/전환 요청 | `@a2a-js/sdk` (Apache-2.0) | 장 8, 장 10 | **구현 완료** |
| `packages/web3-settlement` | Maroo L1 발행자 충전형 OKRW 전환 풀, PCL 한도 정책, ERC-8004 신원/평판, x402 결제, 로컬 시뮬레이션 & 설정화 Viem 어댑터 | `@maroo-chain/viem`, `@x402/core` (Apache-2.0) | 장 11, 장 12, 장 14 | **구현 완료** |
| `contracts/` | Foundry Solidity `OkrwConversionPool.sol` (설정화 OKRW 주소, 멱등성, 건당 한도, 비상 정지) | `@maroo-chain/contracts` (Apache-2.0) | 장 11, 장 14 | **구현 완료 (`forge test` 통과)** |
| `packages/phone-control` | 보조 화면 제어 드라이버(`MobileMcpDriver`, `MockPhoneDriver`), OpenAI-호환 모델 백엔드, 가시적 중단·가치 이동 차단 가드 | `@mobilenext/mobile-mcp` (Apache-2.0) | 장 1, 장 5 | **구현 완료** |
| `packages/demo` | 단일 명령 CLI E2E 데모(`pnpm demo`) + 모바일 친화적 웹 데모 UI(`pnpm demo:ui`) | Node `node:http` | 장 18 | **구현 완료** |

### 계획 중 / v1 범위 밖 (Planned / Out of Scope in v1)
- **로컬 퍼스트 CRDT 동기화(장 2) & WireGuard/Tailscale/SPIFFE 사설망 신원(장 3~4)**: v1은 단일 호스트/로컬 HTTP에서 동작하며, 다중 기기 동기화와 사설 오버레이 네트워킹은 v2 로드맵입니다.
- **영속 저장소(SQLite/Postgres)**: v1의 nonce·잔액·에스크로·전환 풀 로컬 시뮬레이터는 인메모리 저장소를 사용합니다. 실서비스에서는 영속 DB 및 분산 락이 필요합니다.
- **WebGL 3D 공간 유통 UI(장 16)**: v1은 모바일 친화적 2D 반응형 웹 UI에 집중했습니다.
- **Maroo 실 테스트넷 배포**: **2026-12-30 14:00–16:00 KST Maroo 테스트넷 리셋**으로 체인 ID와 프리컴파일 주소가 변경되므로, v1에서는 체인 ID·RPC·컨트랙트 주소를 모두 환경변수(`MAROO_*`)로 외부화하고 오프라인 로컬 시뮬레이션 모드를 기본으로 제공합니다.

---

## 3. 가치 전환 시퀀스 (End-to-End Flow)

```
[사용자 / A2A 에이전트]
   │ 1. 견적 요청 (app.starlight.quest: 10,000 GOLD → 1,000 OKRW, 유효기간 5분)
   ▼
[PartnerValueApp.getQuote()]
   │ 2. 사용자 1회용 동의 발급 (Ed25519 서명: appId + quoteId + amount + rate + recipient 바인딩)
   ▼
[PolicyEngine.evaluateActionPolicy()] ──(변조·만료·재사용·한도초과)──▶ [FAIL-CLOSED 거부]
   │ 3. 통과 (nonce 소비)
   ▼
[PartnerValueApp.hold(quoteId, idempotencyKey)]  (available → held 잠금)
   │
   ▼
[Maroo SettlementAdapter.settleFromConversionPool()]  (발행자 충전형 OKRW 풀 → 사용자 지갑)
   ├── 성공 ──▶ [PartnerValueApp.commit()] ──▶ [Ed25519 SignedReceipt 발급]
   └── 실패 ──▶ [PartnerValueApp.release() 자동 보상] (held → available 전액 복구) ──▶ [실패 영수증 발급]
```
