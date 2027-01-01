**언어:** [English](./README.md) | 한국어 | [简体中文](./README.zh.md) | [日本語](./README.ja.md)

# mobile-web3

> **AI 에이전트는 요청만, 승인은 소유자만.** 오너 승인 기반 가치 이전을 위한 오픈소스 App2App SDK·프로토콜과, 단독으로도 쓸 수 있는 x402 v2 네이티브 코인 결제.

`mobile-web3`는 오픈소스 TypeScript SDK이자 `mobile-web3-app2app/v1` 프로토콜의 레퍼런스 구현입니다. 질문은 하나입니다. AI 에이전트가 가치 이전을 요청하되, 실행은 소유자가 서명한 1회용·견적 바인딩 [EIP-712](./docs/spec/v1/SPEC.md#5-eip-712-typed-data-and-domain-separation) 승인이 있을 때만 일어나게 하려면? 에이전트는 소유자의 키를 갖지 못하고, 서명된 조건을 바꿀 수 없고, 승인을 재사용할 수 없습니다. 같은 저장소에 모든 EVM 체인에서 단독으로 동작하는 [x402 v2 네이티브 코인 결제](#x402-v2-네이티브-코인-결제)도 포함합니다.

**핵심과 포함된 레퍼런스 구현**

- **재사용 가능한 핵심.** 요청 → 견적 → 소유자 승인 → 정산 → 영수증 흐름, 독립된 [v1 명세](./docs/spec/v1/SPEC.md)([OpenAPI](./docs/spec/v1/openapi.yaml), [JSON Schema](./docs/spec/v1/schemas/)), [`policy-ifc`](./packages/policy-ifc/README.md)의 승인·정책 엔진, 전송 바인딩(MCP, A2A, [MeshKit](./examples/meshkit/))은 특정 앱에 묶여 있지 않습니다. 다른 포인트 프로그램은 [`PartnerValueApp`](./packages/app2app/README.md) 인터페이스로 연결하고, 정산은 인메모리·로컬 Anvil·Maroo 테스트넷 구현을 가진 교체 가능한 정산 인터페이스(`OkrwPoolSettler`) 뒤에 있습니다. 같은 승인 패턴을 A2A, AP2, MCP에 대응시키는 논의 초안은 [docs/spec/extensions](./docs/spec/extensions/README.md)에 있습니다.
- **포함된 레퍼런스 구현(기본 프로필).** 이 저장소에서 실제로 실행되는 코드는 **앱 포인트 ↔ OKRW**라는 한 가지 프로필을 끝까지 제공합니다. OKRW는 Maroo의 원화 표시 네이티브 코인입니다. [`OkrwConversionPool`](./contracts/src/OkrwConversionPool.sol) 컨트랙트, MCP 서버, A2A 바인딩, iOS 데모와 테스트가 모두 이 프로필에서 동작합니다. KRW/OKRW는 흐름을 끝까지 검증하는 포함된 레퍼런스 구현입니다.
- **현재 범위.** v1 메시지 형식은 포인트 ↔ OKRW만 다룹니다. ERC-20 토큰이나 다른 스테이블코인으로의 정산은 구현되어 있지 않으며, 포함된 x402 흐름도 네이티브 코인 전용입니다. 다른 자산은 이 버전의 스위치가 아니라 이 패턴 위에 올리는 새 프로필이 필요합니다. [한계](#한계)를 참고하세요.

가상 파트너 앱을 사용하는 독립 프로토타입이며 실제 자금은 오가지 않습니다. Maroo와 제휴 관계가 없습니다. 자세한 내용은 [실행 환경](#실행-환경)을 참고하세요.

[![iOS 앱 두 개로 실행한 데모: 소유자가 첫 전환을 거절하고 두 번째 전환을 승인하며, 승인 재사용은 거부됨](./docs/assets/demo-ios.gif)](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-ko.mp4)

**[▶ 한국어 내레이션 영상 보기](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-ko.mp4)**

<sub>iOS 시뮬레이터에서 네이티브 앱 두 개를 실행한 화면입니다. 소유자는 첫 요청을 거절하고, 두 번째 요청은 MW3 Wallet 안에서 만든 EIP-712 서명으로 승인합니다. 전환은 로컬 Anvil에서 정산되며, 같은 승인을 다시 쓰면 `NonceAlreadyUsed`로 거부됩니다. 에이전트는 LLM이 아니라 정해진 동작을 실행하는 스크립트이고, 데모용 키를 사용하며 실제 자금은 오가지 않습니다. [iOS 데모 실행하기](./examples/ios/README.ko.md): `pnpm demo:ios`. 이 명령은 항상 로컬 Anvil을 사용하며, [LLM 에이전트 버전은 Maroo 테스트넷에서 정산할 수 있습니다](./examples/ios/README.ko.md#maroo-테스트넷에서-실행하기).</sub>

https://github.com/user-attachments/assets/4f2047bf-513a-49bb-b66f-fce05da98f7c

## 30초로 보는 동작 방식

```mermaid
flowchart TD
  request["에이전트가 전환 요청"] --> quote["파트너가<br/>정확한 견적 제공"]
  quote --> owner("소유자가 견적 확인")
  owner -->|"EIP-712 서명"| checks("파트너와<br/>컨트랙트 검증")
  owner -->|"거절"| rejected["거절:<br/>서명도 지급도 없음"]
  checks -->|"모두 통과"| settled["정산: 서명된<br/>수신자에게 지급"]
  checks -->|"변경, 재사용, 만료"| refused["거부: 지급 없음"]
```

### 에이전트가 절대 할 수 없는 일

이 저장소의 [`OkrwConversionPool` 구현](./contracts/src/OkrwConversionPool.sol)으로 정산하는 아웃바운드 전환(포인트 → OKRW)에 적용됩니다.

- **해당 파트너에 등록된 소유자의 유효한 EIP-712 승인 없이 정산하기.** 서명이 유효해도 소유자가 등록되지 않았으면 온체인에서 정산을 거부합니다. EOA의 65바이트 서명과 배포된 스마트 지갑의 ERC-1271 서명을 모두 지원합니다.
- **소유자가 이미 서명한 승인을 바꾸기.** 서명이 금액, 수신자, 만료 시각을 모두 포함하므로 하나라도 바꾸면 무효가 됩니다.
- **승인을 재사용하기.** 소유자 nonce와 전환 ID는 각각 한 번만 정산됩니다.
- **프로토콜을 통해 소유자의 개인 키를 얻기.** 에이전트는 완성된 서명만 받습니다. 개인 키는 에이전트의 셸이나 파일 접근 권한이 닿지 않는 곳에 두세요.

발행사 또는 해당 파트너의 등록 담당자만 소유자를 등록할 수 있습니다. 발행사와 등록 담당자의 키는 코디네이터 키와 분리하고, 에이전트에 코디네이터 키를 주지 마세요. 풀은 오프체인 포인트 잔액이나 파트너 원장과 `quoteHash`가 일치하는지는 검증하지 않습니다. ERC-6492는 오프체인에서만 검증합니다. 아직 배포되지 않은 지갑은 정산 체인에 먼저 배포한 뒤 ERC-1271 서명을 제출해야 합니다. [보안 모델](./docs/spec/v1/SECURITY.md#compromised-relayer-or-coordinator)(영어)을 참고하세요.

## 60초 만에 시작하기

Node.js `>= 22.13`(`node:sqlite` 사용)과 pnpm `>= 10`이 필요합니다. 여기서는 CLI 시뮬레이션을 실행하므로 Foundry가 필요 없습니다.

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install
pnpm demo:sim
```

웹 UI를 보려면 `pnpm build && pnpm demo:ui`를 실행하고 <http://127.0.0.1:3402>를 여세요.

위에 나온 iOS 데모는 별도 설정이 필요하며, Apple Silicon Mac과 Xcode, Foundry가 있어야 합니다. [`examples/ios`](./examples/ios/)를 참고하세요.

## 왜 필요한가

- **요청은 권한이 아닙니다.** 프롬프트 인젝션을 당했거나 오작동하는 에이전트도 전환을 요청할 수는 있지만, 소유자의 승인 서명은 만들 수 없습니다.
- **승인 하나는 정확히 한 견적에만 유효합니다.** 소유자는 앱, 금액, 환율, 수신자, 만료 시각을 묶는 v1 EIP-712 `OwnerApproval`에 서명합니다. 변경·재사용·만료된 승인은 거부되며, 승인이 있어도 지출 한도는 그대로 적용됩니다.
- **사용자는 양방향으로 전환할 수 있습니다.** 포인트를 원화 스테이블코인 OKRW로 바꾸고, OKRW를 포인트로 바꿀 수 있습니다.
- **발행사에는 유출뿐 아니라 유입도 생깁니다.** OKRW를 포인트로 전환하면 발행사 풀에 OKRW가 들어옵니다. 보너스 포인트는 앱 안에서만 쓸 수 있어 현금화되지 않습니다.

## App2App Protocol v1 명세와 적합성 검사

App2App Protocol(`mobile-web3-app2app/v1`)은 파트너 앱, 에이전트, 소유자가 견적·승인·전환·영수증을 주고받는 방식을 정의합니다. 이 SDK를 쓰지 않는 팀도 명세에 따라 구현할 수 있습니다.

| 자료 | 내용 |
| :--- | :--- |
| [명세](./docs/spec/v1/SPEC.md) | 규범 문서(영어) |
| [한국어 요약](./docs/spec/v1/SPEC.ko.md) | 한국어 개요 |
| [OpenAPI](./docs/spec/v1/openapi.yaml), [JSON Schema](./docs/spec/v1/schemas/) | 기계가 읽을 수 있는 HTTP API와 메시지 형식 |
| [보안](./docs/spec/v1/SECURITY.md), [규제 준수](./docs/spec/v1/COMPLIANCE.md) | 보안 모델과 규제 검토 사항 |
| [참조 파트너 서버](./examples/partner-server/) | 파트너 HTTP 서버 예제 |

파트너 서버를 검사하거나 검사 도구를 자체 점검하려면 다음을 실행하세요.

```bash
pnpm conformance <url>
pnpm conformance -- --self-test
```

**현재 성숙도: 프로토타입이며 상용 환경에 쓸 수 없습니다**

- **정산은 로컬 체인과 Maroo 테스트넷에서만 실행했습니다.** 현재 풀은 Maroo 테스트넷에 배포하고 소스 검증까지 마친 [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF)입니다. 이 풀에서 등록된 소유자의 정산, 재사용 거부, 미등록 소유자 거부, 납부자별 인바운드 에스크로 동작을 확인했습니다. 별도의 iOS LLM 에이전트 데모에서도 이 풀에서 정산과 재사용 거부를 확인했습니다. 더 오래된 EOA 전용 풀에서도 2026-12-31에 스크립트를 다시 실행해 정산과 재사용 거부를 확인했습니다(블록 74632). 이 재실행에는 iOS 앱을 사용하지 않았습니다. 레벨 1 적합성 검사와 메인테이너가 확인한 iOS 앱 두 개 사이의 정산([트랜잭션 `0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d), 블록 22394)은 [이전 컨트랙트](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732)에서 실행한 과거 기록입니다. 이전 컨트랙트는 구버전(서명 없는 settle 포함, 폐기)이며, 두 실행 모두 현재 풀에서는 다시 하지 않았습니다. [배포 기록](./docs/deployments/maroo-testnet.md)을 참고하세요.
- **두 iOS 데모는 기본 네트워크가 다릅니다.** `pnpm demo:ios`는 항상 로컬 Anvil을 사용합니다. LLM 에이전트 iOS 앱용 서버인 `pnpm demo:llm-agent`는 `--network anvil`을 지정하지 않으면 Maroo 테스트넷을 사용합니다. Maroo에서 실행하려면 `MW3_WALLET_NETWORK=maroo`로 빌드한 MW3 Wallet, 코디네이터 키, 풀의 충분한 tOKRW 잔액도 필요합니다. [Maroo 테스트넷에서 실행하기](./examples/ios/README.ko.md#maroo-테스트넷에서-실행하기)를 참고하세요.
- **소유자 승인 형식은 하나입니다.** SDK, MCP 서버, A2A 바인딩은 v1 EIP-712 `OwnerApproval`을 사용하며 기존 Ed25519 소유자 승인은 거부합니다. Ed25519는 파트너 영수증과 A2A/MeshKit 전송 서명에만 사용되며 소유자 승인을 대신하지 않습니다. [패키지 대응 관계](./docs/architecture.ko.md#13-app2app-protocol-v1-대응-관계)를 참고하세요.
- **x402 v2는 데모입니다.** 네이티브 결제 흐름은 소유자 승인과 별개이며 x402 명세 전체를 구현하지 않습니다.
- **ERC-8004는 선택 사항입니다.** [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004)는 이더리움 표준 초안(draft)이며, 이 프로토콜은 여기에 의존하지 않습니다.
- **외부 감사를 받지 않았습니다.** 프로토콜과 컨트랙트 모두 외부 감사를 받지 않았으므로 메인넷이나 실제 자금에 사용하지 마세요. 적합성 검사 통과가 보안 감사를 대신하지는 않습니다.

## 소유자 승인 MCP 서버

`mobile-web3-mcp`를 사용하면 MCP 호스트에서 잔액 조회, 견적, 전환 요청을 할 수 있습니다. 서버에는 서명 키가 아닌 소유자의 **EVM 주소**만 전달합니다. 소유자는 서버 밖에서 `mobile-web3-owner-signer`로 견적마다 서명합니다.

1. 에이전트가 견적을 요청합니다.
2. 소유자가 견적 요약을 확인하고 개인 키로 서명합니다.
3. 에이전트가 서명된 승인을 제출하면 서버가 검증한 뒤 전환합니다.

**[Claude Desktop, Claude Code, Cursor에서 설정하기](./docs/mcp-setup.md)**

이 분리는 에이전트가 개인 키를 읽을 수 없을 때만 유효합니다. 에이전트가 셸이나 파일에 접근할 수 있다면 키와 서명 도구를 다른 OS 계정이나 다른 기기에 두세요. 기본 제공 서버는 잔액을 메모리에 저장하는 로컬 시뮬레이션입니다.

## x402 v2 네이티브 코인 결제

EVM 체인의 네이티브 가스 코인으로 HTTP 리소스 요금을 받습니다. x402 v2 `exact` 스킴과 `transaction-proof` 전송 방식을 사용하며, 자산은 [ERC-7528](https://eips.ethereum.org/EIPS/eip-7528) 네이티브 주소로 표시합니다.

```bash
pnpm demo:x402-anvil   # Foundry(Anvil) 필요
```

데모는 로컬 체인에서 `402` → 네이티브 전송 → `200` → 같은 증명 재사용 거부(`duplicate_settlement`) 순서로 실행됩니다.

x402 결제는 소유자 승인을 거치지 **않습니다.** 클라이언트가 전달받은 지갑에서 바로 결제하므로, 에이전트에 맡길 때는 `maxAmountWei`와 `allowedPayTo`를 설정하세요.

### 스펙 준수 현황 (transaction-proof, EVM)

스펙을 완전히 준수하는 구현은 **아닙니다.**

**구현됨**

- 최상위 네이티브 전송에 대한 `signature` 바인딩 모드와 EIP-191 서명. 체인 리더가 `getCode`와 `readContract`를 제공하면 ERC-1271도 지원합니다.
- 스펙 순서에 따른 `/settle` 검사와 스펙 오류 코드, 증명 유효기간, 확인 수가 부족할 때의 `settlement_pending`.
- 결제를 한 번만 쓰도록 기록하는 원자적 SQLite 저장소. 단일 호스트에서 재시작 후에도 유지됩니다. `InMemoryConsumptionStore`는 스펙 비준수이며 테스트용입니다.
- 클라이언트의 결제 전 검증과, 같은 결제를 다시 제출하는 재시도.

**미구현**

- `/supported` 엔드포인트. `supportedKind()`만 제공합니다.
- `commitment`(EVM 미정의) 및 `instrument` 바인딩 모드.
- ERC-20 전송과 컨트랙트 내부의 네이티브 전송.
- 실제 요청에서 `http:1`·`mcp:1` 요청 해시 계산. 서버가 직접 설정해야 하며, 클라이언트는 호출자가 넘긴 해시만 확인합니다.
- `payment-identifier` 확장.
- 같은 `payTo`를 쓰는 다른 결제 방식 배제. 이 방식으로만 받는 주소를 사용하세요.
- 여러 호스트가 공유하는 소비 저장소.

리더에 `getChainId`가 없으면 체인 ID 검사를 건너뜁니다. 전송 방식 스펙에 없는 조건에는 x402 코어 오류 코드를 사용합니다. `pnpm demo:ui`의 x402 엔드포인트는 기본적으로 체인에 연결되어 있지 않아 `402` 응답만 제공하고 모든 증명을 거부합니다.

## 파트너 앱 직접 만들기

다른 포인트 프로그램을 연결하려면 `PartnerValueApp`을 구현하세요. [커스텀 파트너 앱 예제](./examples/custom-partner-app/)에 작동하는 작은 앱과 재사용 가능한 적합성 검사가 있습니다.

현재 버전은 `fictional: true`로 표시된 앱만 허용하므로 실제 상용 파트너는 등록할 수 없습니다.

[활용 사례 예제](./examples/use-cases/README.ko.md): v1이 지원하는 범위와 확장이 필요한 부분을 구분한 여덟 가지 승인 시나리오입니다.

[MeshKit 연동 예제](./examples/meshkit/): 이재규 교수(Q00)의 [MeshKit](https://github.com/Q00/meshkit)으로 파트너 서버 앞단에서 앱 간 MCP 호출과 영수증에 서명합니다. 전환은 소유자의 서명으로만 승인됩니다. `--maroo`는 Maroo 테스트넷에서 정산하고, [`examples/meshkit/ios`](./examples/meshkit/ios/)는 MeshKit Swift SDK로 만든 Swift 클라이언트입니다.

## 패키지와 아키텍처

| 패키지 | 역할 |
| :--- | :--- |
| [`app2app`](./packages/app2app/README.md) | 파트너 앱 인터페이스, 전환 코디네이터, 서명 영수증 |
| [`policy-ifc`](./packages/policy-ifc/README.md) | 소유자 승인, 지출 한도, 모델에 전달하기 전 민감 정보 차단 |
| [`mcp-server`](./packages/mcp-server/README.md) | MCP 서버와 소유자 서명 도구 |
| [`web3-settlement`](./packages/web3-settlement/README.md) | OKRW 정산과 x402 결제 |
| [`shared`](./packages/shared/README.md) | 공유 타입과 해시 |
| [`demo`](./packages/demo/README.md) | CLI 및 웹 데모 |
| [`a2a`](./packages/a2a/README.md) | 보조: 서명된 에이전트 간 요청 |
| [`phone-control`](./packages/phone-control/README.md) | 보조: 가치 이동을 거부하는 허용목록 기반 화면 제어 |

풀·에스크로 컨트랙트는 [`contracts/`](./contracts/)에 있습니다. Maroo의 OKRW는 ERC-20 토큰이 아니라 18 decimals의 네이티브 가스 코인입니다.

아키텍처 문서는 [한국어](./docs/architecture.ko.md)와 [영어](./docs/architecture.md)로 제공합니다.

## 실행 환경

| 환경 | 실행되는 것 |
| :--- | :--- |
| **로컬 시뮬레이션** | 파트너 앱, 잔액, 기본 제공 MCP 서버, CLI 데모. 모두 메모리에서 실행 |
| **로컬 Anvil** | 온체인 풀 정산, 에스크로, x402 E2E, 스크립트 방식의 [iOS 데모](./examples/ios/README.ko.md)(`pnpm demo:ios`). Anvil의 공개 개발용 키와 iOS 지갑에서 생성한 데모용 소유자 키 사용 |
| **Maroo 테스트넷** | `e7e1287`에서 배포하고 소스를 검증한 [`OkrwConversionPool`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF). 아웃바운드 정산, 재사용 거부, 인바운드 에스크로 동작을 확인. 레벨 1 적합성 검사와 iOS 앱 두 개 사이의 정산은 폐기한 이전 컨트랙트에서 실행([배포 기록](./docs/deployments/maroo-testnet.md)). 네이티브 잔액과 ERC-8004 레지스트리의 **읽기 전용** 조회는 2026-12-30 리셋 전에 실행 |
| **화면 제어** | 데모는 모의 드라이버, 드라이버 테스트는 주입한 클라이언트 사용. **실제 기기에서는 미검증** |

### 한계

- **독립 프로젝트입니다.** 이 Apache-2.0 프로토타입은 **Maroo(Hashed Open Finance)와 제휴하거나 Maroo의 보증·후원을 받지 않았습니다.**
- **파트너는 가상입니다.** 한별 카드와 별빛 퀘스트는 **가상 앱**(`fictional: true`)입니다. 실제로 사용하려면 발행사·파트너 계약, 유동성 구조, 파트너 SDK가 필요합니다.
- **재시작하면 상태가 사라집니다.** 잔액, 견적, 승인, 코디네이터 상태는 메모리에만 있습니다. x402 저장소만 영속적이며 단일 호스트용입니다. 상용 환경에는 영속 공유 저장소와 분산 락이 필요합니다.
- **테스트넷 전용입니다.** Maroo 배포는 2026-12-30 리셋 이후의 테스트넷(체인 ID `4100101`)에만 있으며, 테스트넷이 다시 리셋되면 사라집니다. 이전 읽기 전용 확인 결과는 리셋 전 체인의 것이므로 더 이상 유효하지 않습니다. 테스트넷 파트너 서버는 인바운드 전환과 정산 되돌리기를 지원하지 않습니다. 주소와 트랜잭션은 [배포 기록](./docs/deployments/maroo-testnet.md)에 있습니다.
- **규제 검토가 필요합니다.** 게임산업진흥법(게임 재화 환전), 전자금융거래법(선불전자지급수단), 가상자산이용자보호법 등이 적용될 수 있습니다.

## 개발

```bash
pnpm build
pnpm test

# 컨트랙트 테스트와 Anvil E2E 테스트 (Foundry 필요)
cd contracts && forge build && cd ..
pnpm test:contracts
pnpm test

# Maroo 테스트넷 읽기 전용 확인: 키와 트랜잭션 없음
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
```

`anvil`이나 컴파일된 컨트랙트가 없으면 Anvil 테스트는 건너뜁니다.

### Maroo 테스트넷 스크립트

테스트넷 배포, E2E 실행, 파트너 서버 스크립트는 `scripts/maroo-testnet/`에 있습니다(`pnpm maroo:deploy`, `pnpm maroo:e2e`, `pnpm maroo:partner`). 읽기 전용 확인과 달리 배포와 정산에는 tOKRW가 있는 테스트넷 키가 필요합니다. 스크립트는 저장소 밖의 `~/.mobile-web3/maroo-testnet.env`에서 키를 불러옵니다. 키는 절대 커밋하지 말고, 이 테스트넷 전용으로 만든 키만 사용하세요.

네트워크 정보, 파우셋, 실행 결과는 [배포 기록](./docs/deployments/maroo-testnet.md)을 참고하세요.

<details>
<summary>Maroo 환경변수</summary>

| 변수 | 의미 |
| :--- | :--- |
| `MAROO_RPC_URL` | 기본값 `https://rpc-testnet.maroo.io` |
| `MAROO_CHAIN_ID` | 설정하지 않으면 테스트넷 확인 스크립트가 RPC에서 조회 |
| `MAROO_NETWORK_NAME`, `MAROO_NATIVE_SYMBOL` | 네트워크 이름과 코인 기호(예: `tOKRW`) |
| `MAROO_OKRW_ADDRESS` | `IOkrw` 프리컴파일. ERC-20 토큰이 아님 |
| `MAROO_AGENT_PRECOMPILE_ADDRESS` | `IAgent` 프리컴파일 |
| `MAROO_IDENTITY_REGISTRY_ADDRESS`, `MAROO_REPUTATION_REGISTRY_ADDRESS` | ERC-8004 레지스트리 |
| `MAROO_PCL_ADDRESS`, `MAROO_CONVERSION_POOL_ADDRESS`, `MAROO_ESCROW_ADDRESS` | PCL, 풀, 에스크로 주소 |

</details>

## 기여와 보안

- [기여 안내](./CONTRIBUTING.md)
- [보안 정책](./SECURITY.md)
- [변경 이력](./CHANGELOG.md)
- [제3자 오픈소스 고지](./THIRD_PARTY_NOTICES.md)
- [Apache License 2.0](./LICENSE)
