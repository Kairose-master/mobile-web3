# mobile-web3

**동의 기반 App2App 양방향 가치 전환(OKRW ↔ 앱 포인트·골드), 결정적 정보흐름제어(IFC), A2A 에이전트 위임, 보조 화면 제어를 하나로 묶은 오픈소스 모노레포 (Apache-2.0)**

> **독립 오픈소스 테스트넷 프로토타입 고지**
> - 본 프로젝트는 **독립 오픈소스 프로젝트**이며 **Maroo(Hashed Open Finance)**의 공식 저장소나 제휴 프로젝트가 아닙니다.
> - 본 저장소는 **테스트넷 및 로컬 시뮬레이션 프로토타입**입니다. 실제 앱 내 포인트·게임 재화와 원화 스테이블코인(OKRW) 간 전환을 상용화하려면 **발행자·파트너 앱 간 계약, 정산 유동성 구조, 전자금융거래법·가상자산이용자보호법 등 관련 법규 및 규제 검토**가 필수입니다.
> - **Maroo 테스트넷 리셋 안내**: Maroo 테스트넷은 **2026-12-30 14:00–16:00 KST**에 리셋되며 체인 ID와 프리컴파일 주소가 변경됩니다. 본 저장소는 체인 ID·RPC·컨트랙트 주소를 하드코딩하지 않고 모두 환경변수(`MAROO_*`)로 설정하도록 설계했습니다. 오프라인에서도 `maroo-local-simulation` 모드로 전체 흐름을 실행할 수 있습니다.

---

## 핵심 아이디어

스마트폰 화면을 눌러서 결제·포인트 전환을 처리하는 방식은 프롬프트 인젝션, 이중 차감, 감사 추적 불가 위험이 큽니다. `mobile-web3`는 **구조화된 App2App 가치 전환 인터페이스**를 중심에 둡니다.

1. **양방향 App2App 가치 전환 (`packages/app2app`)**
   - 동의한 파트너 앱이 `manifest`, `balance`, `quote`, `hold`, `commit`, `release`, `credit`, `idempotencyKey` 인터페이스를 제공합니다.
   - **인바운드 전환 (핵심 기능: 외부 OKRW → 앱 전용 포인트/골드)**
     - 발행자가 인바운드/아웃바운드 환율, **인바운드 보너스(예: +10% 골드, +5% 포인트)**, 건당 한도를 별도로 설정합니다.
     - 흐름: `소유자 1회용 동의 → 앱 풀/에스크로에 OKRW 납입 → 앱 credit()으로 포인트/골드 지급 → Ed25519 서명 영수증` (지급 실패 시 **OKRW 자동 환불 보상**).
   - **아웃바운드 전환 (앱 포인트/골드 → 외부 OKRW)**
     - 흐름: `소유자 1회용 동의 → 앱 잔액 hold() → 발행자 충전형 OKRW 전환 풀에서 정산 → 앱 commit() + Ed25519 서명 영수증` (정산 실패 시 **자동 release()로 잔액 복구**).
   - **가상 샘플 앱 2종 (명확한 가상 앱)**
     - **별빛 퀘스트 (`app.starlight.quest`, `GOLD`)**: 인바운드 `1 OKRW → 10 GOLD + 10% 보너스(11 GOLD)`, 아웃바운드 `10 GOLD → 1 OKRW`
     - **한별 카드 (`app.hanbyeol.card`, `POINT`)**: 인바운드 `1 OKRW → 1 POINT + 5% 보너스(1.05 POINT)`, 아웃바운드 `1 POINT → 1 OKRW`
2. **모델 투입 전 결정적 IFC & 1회용 승인 (`packages/policy-ifc`)**
   - `secret`, `health`, `payment`, `credentials` 데이터는 LLM 프롬프트에 들어가기 전에 결정적으로 마스킹/차단합니다.
   - 모든 결제·발송·삭제·전환은 **앱·금액·환율·수신자 해시**에 바인딩된 **Ed25519 1회용 승인 토큰**이 필요하며, 재사용·변조·만료 시 Fail-Closed로 거부됩니다.
3. **A2A 에이전트 대리 요청 (`packages/a2a`)**
   - 공식 `@a2a-js/sdk` (Apache-2.0) 위에 Ed25519 봉투 서명과 `ReplayGuard`(nonce + 타임스탬프 윈도우)를 결합해, 개인 에이전트가 한도 내에서 견적·전환을 대리 요청할 수 있습니다.
4. **Maroo L1 정산 계층 & Foundry 컨트랙트 (`packages/web3-settlement`, `contracts/`)**
   - 공식 `@maroo-chain/viem`, `@maroo-chain/contracts`, `@x402/core` (모두 Apache-2.0)를 재사용합니다.
   - 오프라인 **Maroo 로컬 시뮬레이션 모드**와 환경변수 기반 **`MarooViemAdapter`**, 그리고 `OkrwConversionPool.sol` Foundry 컨트랙트를 제공합니다.
5. **보조 화면 제어 (`packages/phone-control`) — 가치 이동 원천 차단**
   - 공식 `@mobilenext/mobile-mcp` (Apache-2.0) 어댑터와 OpenAI-호환 모델 백엔드(Ollama/vLLM 등 로컬 모델 연결 가능), 가시적 중단(`emergencyStop`)을 제공합니다.
   - 화면 제어는 읽기/탐색 보조 수단 전용이며, 가치 이동(결제·전환·출금) 시도는 `DENY_SCREEN_CONTROL_VALUE_TRANSFER`로 원천 차단됩니다.

---

## 빠른 시작 (로컬 빌드·테스트·데모)

### 사전 요구 사항
- **Node.js 22+** 및 **pnpm 10+**
- (선택, 컨트랙트 테스트용) **Foundry (`forge`)**

### 1. 설치 및 전체 빌드·테스트
```bash
pnpm install
pnpm build
pnpm test
```

### 2. 단일 명령 End-to-End CLI 데모
인바운드 전환(+보너스), 인바운드 실패 시 자동 OKRW 환불, 아웃바운드 전환, 아웃바운드 실패 시 자동 `release()`, A2A 대리 요청·재전송 차단, IFC 사전 필터링·화면 제어 가치 이동 차단을 한 번에 실행합니다.
```bash
pnpm demo
```

### 3. 모바일 친화적 웹 데모 UI
```bash
pnpm demo:ui
```
브라우저에서 `http://127.0.0.1:3402`를 열면 모바일 뷰포트에 맞춘 인터랙티브 UI에서 인바운드/아웃바운드 전환, 1회용 동의 확인, 실패 시뮬레이션(자동 환불/해제), Ed25519 서명 영수증 검증을 직접 체험할 수 있습니다.

### 4. Foundry 스마트 컨트랙트 테스트
```bash
pnpm test:contracts
# 또는
cd contracts && forge test -vv
```

---

## Maroo 네트워크 설정 (하드코딩 없음)

2026-12-30 테스트넷 리셋 이후 새 체인 ID와 프리컴파일 주소를 환경변수로 주입할 수 있습니다.

```bash
export MAROO_RPC_URL="https://<new-maroo-rpc>"
export MAROO_CHAIN_ID="<new-chain-id>"
export MAROO_OKRW_ADDRESS="0x..."
export MAROO_PCL_ADDRESS="0x..."
export MAROO_IDENTITY_REGISTRY_ADDRESS="0x..."
export MAROO_REPUTATION_REGISTRY_ADDRESS="0x..."
export MAROO_CONVERSION_POOL_ADDRESS="0x..."
```

---

## 문서 및 라이선스

- 아키텍처 및 책 장 매핑: [`docs/architecture.md`](./docs/architecture.md)
- 오픈소스 재사용 및 제3자 라이선스 고지: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)
- 라이선스: [Apache License 2.0](./LICENSE)
