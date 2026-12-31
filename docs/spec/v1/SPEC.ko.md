# Mobile-Web3 App2App Protocol v1 한국어 가이드

AI 에이전트는 앱 포인트와 OKRW 간 전환을 **요청만** 하고, **승인은 소유자만** 할 수 있게 하는 프로토콜입니다.

- 프로토콜 ID: `mobile-web3-app2app/v1`
- `protocolVersion`: `1.0`

이 문서는 연동 개발자를 위한 요약이며 규범 문서가 아닙니다. 내용이 다르면 영어 원문인 [SPEC.md](./SPEC.md)를 따릅니다.

> **프로토타입이며 상용 환경에서 쓸 수 없습니다.**
> - 정산은 로컬 Anvil, 메모리 기반 Maroo 시뮬레이터, [Maroo 테스트넷](../../deployments/maroo-testnet.md)에서만 실행했습니다.
> - x402 결제는 데모입니다.
> - 외부 보안 감사를 받지 않았습니다. 실제 자금에 사용하지 마세요.

## 1. 역할과 구조

| 역할 | 하는 일 | 할 수 없는 일 |
| :--- | :--- | :--- |
| 파트너 앱(발행사) | 포인트 잔액 관리, 견적, 승인 검증, 영수증 서명 | 소유자 대신 승인 |
| 소유자 | 조건을 확인하고 승인 | |
| AI 에이전트 | 견적과 전환 요청 | 서명, 승인, 한도 상향 |
| 소유자 서명기 | 조건을 보여 주고 소유자 키로 서명 | 소유자 확인 없이 서명 |
| 정산(체인) | OKRW 이동과 기록 | 앱 포인트 잔액 확인 |
| 코디네이터(릴레이어) | 메시지 전달, 보류와 정산 순서 관리 | 금액·수신자·기한 변경 |

```text
 에이전트 --(1) 견적 요청--------------> 파트너
 에이전트 <-(2) 견적, quoteHash--------- 파트너
 에이전트 --(3) 승인할 내용------------> 소유자 서명기 <--> 소유자
 에이전트 <-(4) 서명된 OwnerApproval---- 소유자 서명기
 에이전트 --(5) 전환 요청 + 승인-------> 파트너 --(6) 정산--> 체인
 에이전트 <-(7) 서명된 영수증----------- 파트너
```

핵심 원칙은 네 가지입니다.

1. **요청은 권한이 아닙니다.** 견적, 위임장, API 키, 결제 증명은 소유자 승인을 대신하지 못합니다.
2. **소유자의 개인 키는 서명기 밖으로 나가지 않습니다.** 에이전트, 파트너, MCP 서버 어디에도 두지 않습니다.
3. **가치를 옮기는 쪽이 승인을 직접 검증합니다.**
4. **확인할 수 없으면 거부합니다.**

## 2. EIP-712 승인

### 서명 도메인

```text
name: "MobileWeb3App2App"
version: "1"
chainId, verifyingContract: 파트너 매니페스트의 값
salt: keccak256(utf8(partnerId))
```

`salt`가 파트너마다 다르므로 한 파트너에게 준 승인을 다른 파트너에게 쓸 수 없습니다. 검증할 때는 요청에 담긴 도메인을 믿지 말고, 자체 설정값으로 만든 도메인과 비교하세요.

### 서명 메시지

| 타입 | 용도 |
| :--- | :--- |
| `OwnerApproval` | 전환 한 건의 승인. 금액, 수신자, 에이전트, 방향, 기한을 모두 포함 |
| `DelegationMandate` | 에이전트의 한도. 건당 한도, 기간 한도, 허용 방향, 만료 |
| `Revocation` | 위임장(`0`), 승인(`1`), 파트너 키(`2`) 철회 |

- `direction`: `0`은 outbound(포인트 → OKRW), `1`은 inbound(OKRW → 포인트)
- `allowedDirections`: `1`은 outbound, `2`는 inbound, `3`은 양방향
- 정확한 타입 문자열과 검증용 예제 값은 [SPEC.md 5장](./SPEC.md#5-eip-712-typed-data-and-domain-separation)에 있습니다.

### 승인 절차

1. 견적을 받아 `quoteHash`를 다시 계산합니다. `quoteHash` 필드를 뺀 견적을 RFC 8785로 정규화한 뒤 keccak256을 적용합니다.
2. 서명기가 파트너, 방향, 금액, 수신자, 에이전트, 만료 시각을 보여 줍니다. 에이전트가 쓴 설명이 아니라 **서명할 데이터**에서 가져와야 합니다.
3. 소유자가 확인하고 서명합니다.
4. 파트너는 도메인, 기한, 서명을 검증하고 승인, 요청, 저장된 견적이 모두 일치하는지 확인합니다.
5. nonce와 견적을 사용 처리하고 전환을 생성합니다. 이 과정은 하나의 트랜잭션이어야 합니다.

> **v1.0에서 위임장은 승인을 대신하지 않습니다.** `mandateId`를 보내더라도 전환마다 `OwnerApproval`이 필요하며, 둘 다 통과해야 합니다.

**소유자 승인은 EIP-712만 허용합니다.** Ed25519 서명은 매니페스트에 등록된 키로 파트너 영수증을 검증하거나 A2A/MeshKit 전송을 보호하는 데 쓰이며 소유자 승인을 대신하지 않습니다. v1 웹훅은 HMAC-SHA256을 사용합니다.

### EOA와 스마트 컨트랙트 지갑 서명

- `OwnerApproval`, `DelegationMandate`, `Revocation`의 JSON `signature`는 비어 있지 않은 바이트열을 `0x` 접두사가 붙은 16진수로 인코딩한 값입니다. 접두사를 포함해 최대 4096자입니다.
- 외부 소유 계정(EOA)은 정확히 65바이트인 `r || s || v` 서명을 사용합니다. 높은 `s` 값과 27 또는 28이 아닌 `v`는 거부하며, 복구한 주소가 소유자 주소와 일치해야 합니다.
- 배포된 ERC-1271 지갑은 가변 길이 서명을 사용합니다. 검증기는 같은 EIP-712 다이제스트와 서명을 소유자 컨트랙트의 `isValidSignature(bytes32,bytes)`에 전달하고, 호출이 성공해 매직 값 `0x1626ba7e`를 반환할 때만 서명을 인정합니다. EOA의 길이, `s`, `v` 제한은 컨트랙트 지갑 서명에 적용되지 않습니다. 도메인, nonce, 재사용 방지, 만료 규칙은 지갑 유형에 관계없이 같습니다. `Revocation`에는 만료가 없습니다.
- 오프체인에서는 `@mobile-web3/protocol`의 `verifyOwnerApproval`, `verifyDelegationMandate`, `verifyRevocation`에 `publicClient`를 넘기면 ERC-1271과 미배포 지갑의 ERC-6492 서명을 검증할 수 있습니다. 풀은 ERC-6492 래퍼를 검증하지 않습니다. 온체인 정산 전에 해당 체인에 지갑을 배포하고, 배포된 지갑이 ERC-1271로 인정하는 서명을 제출해야 합니다.

### 온체인 소유자 등록부

`OkrwConversionPool`은 `(partnerIdHash, owner) -> accountIdHash`를 저장합니다. `accountIdHash`가 0이 아닌 `bytes32`이면 해당 파트너에 등록된 소유자입니다. 발행사만 `setPartnerRegistrar`로 파트너 등록 담당자를 지정할 수 있고, 발행사 또는 해당 파트너의 등록 담당자만 `registerOwner`, `registerOwners`, `revokeOwner`를 호출할 수 있습니다. 등록 여부는 `isRegisteredOwner`로 확인합니다.

`settleOutboundWithOwnerApproval`은 승인에 명시된 파트너와 소유자의 등록 여부를 항상 확인합니다. 등록되지 않았거나 등록이 철회되면 `OwnerNotRegistered`로 정산을 거부합니다. 풀은 오프체인 포인트 잔액이나 파트너 기록과 `quoteHash`가 일치하는지는 검증하지 않습니다. 이 검증은 파트너가 맡으며, 발행사와 등록 담당자의 키는 코디네이터 키와 분리해야 합니다.

### 반드시 지킬 규칙

- 금액과 nonce는 10진수 **문자열**, 시각은 초 단위 Unix **정수**입니다. OKRW는 소수점 18자리입니다.
- nonce는 순서가 없으며 한 번만 쓸 수 있습니다. 256비트 난수를 권장합니다.
- 견적 유효 시간은 300초를 권장하며 최대 3600초입니다.
- 보류나 에스크로 직전에 승인 기한과 철회 여부를 다시 확인합니다.
- 지시가 충돌하면 소유자가 정한 가장 엄격한 조건을 따릅니다.

## 3. 전환 상태

```text
QUOTED -> REQUESTED -> (AWAITING_OWNER_APPROVAL) -> APPROVED
APPROVED -> HELD     -> SETTLING -> SETTLED     포인트 -> OKRW
APPROVED -> ESCROWED -> SETTLING -> SETTLED     OKRW -> 포인트
SETTLED  -> REVERSAL_PENDING -> REVERSED        정산 되돌리기
```

| 상태 | 의미 |
| :--- | :--- |
| `QUOTED` | 견적 발급 |
| `REQUESTED` | 전환 요청 접수 |
| `AWAITING_OWNER_APPROVAL` | 소유자 승인 대기 |
| `APPROVED` | 승인 확인. 아직 가치는 이동하지 않음 |
| `HELD` | 포인트 보류 |
| `ESCROWED` | OKRW 에스크로 보관 |
| `SETTLING` | 정산 중이거나 결과 확인 중 |
| `SETTLED` | 정산 완료 |
| `EXPIRED`, `REJECTED`, `CANCELED` | 보류나 에스크로 전에 종료 |
| `RELEASED` | 정산 실패 또는 중단, 포인트 반환 완료 |
| `REFUNDED` | 정산 실패 또는 중단, OKRW 환불 완료 |
| `REVERSAL_PENDING`, `REVERSED` | 정산 후 반대 거래 진행 중, 완료 |

- **시간 초과는 실패가 아닙니다.** 정산 결과를 모르면 `SETTLING`을 유지하고 대사(reconciliation)를 거친 뒤 결정합니다. 먼저 환불하면 이중 지급이 생길 수 있습니다.
- 보류나 에스크로가 시작되면 취소할 수 없습니다. 정산된 전환은 전액 되돌리기만 가능합니다.
- 전체 전이 표는 [SPEC.md 9장](./SPEC.md#9-conversion-lifecycle)에 있습니다.

## 4. HTTP API

| 엔드포인트 | 용도 | 레벨 |
| :--- | :--- | :--- |
| `GET /v1/manifest` | 파트너 정보, 공개 키, 지원 기능 | 1 |
| `GET /v1/balances/{userId}` | 포인트 잔액 | 1 |
| `POST /v1/quotes` | 견적 생성 | 1 |
| `POST /v1/conversions` | 전환 요청. `Idempotency-Key` 필수 | 1 |
| `GET /v1/conversions/{conversionId}` | 현재 상태 | 1 |
| `GET /v1/receipts/{receiptId}` | 서명된 영수증 | 1 |
| `POST /v1/conversions/{conversionId}/cancel` | 취소 | 2 |
| `POST /v1/conversions/{conversionId}/reverse` | 정산 되돌리기 | 2 |
| `POST /v1/mandates` | 위임장 등록 | 2 |
| `POST /v1/revocations` | 철회 | 2 |

- 요청과 응답 형식은 [OpenAPI](./openapi.yaml)와 [JSON Schema](./schemas/)에 있습니다. 스키마에 없는 필드는 거부합니다.
- **호출자 인증 방식은 v1에 정의되어 있지 않습니다.** 매니페스트를 제외한 모든 엔드포인트에 인증을 직접 적용하고 문서화해야 합니다.
- 응답을 받지 못했다면 같은 `Idempotency-Key`와 같은 본문으로 재시도하거나 상태를 조회하세요. 결과를 확인하기 전에 새 승인을 받지 마세요.

### 웹훅

```text
X-MW3-Signature: t=<Unix 초>,v1=<hex HMAC-SHA256(secret, "<t>.<rawBody>")>
X-MW3-Event-Id: <이벤트 ID>
X-MW3-Partner-Id: <partnerId>
```

1. JSON을 파싱하기 **전에** 원본 바이트로 HMAC을 계산하고 상수 시간으로 비교합니다.
2. 시각 차이가 300초를 넘으면 거부합니다.
3. 헤더의 ID가 본문의 `eventId`, `partnerId`와 같은지 확인하고, 이벤트 ID로 중복을 제거합니다.
4. 웹훅은 알림일 뿐입니다. 가치를 내주기 전에 전환 상태나 영수증을 확인하세요.

### 다른 연결 방식

| 방식 | 핵심 규칙 |
| :--- | :--- |
| MCP | 서버에는 소유자의 EVM 주소만 설정합니다. 견적 도구와 전환 도구를 나누고, 서명은 서버 밖에서 합니다. 채팅의 "네"는 승인이 아닙니다 |
| A2A | Agent Card 확장으로 v1을 표시합니다. A2A 버전과 이 프로토콜의 버전은 다릅니다 |
| x402 v2 | **데모입니다.** 서비스 수수료용이며 소유자 승인을 대신하지 않습니다 |
| ERC-8004 | **이더리움 표준 초안(draft)이며 선택 사항입니다** |

현재 저장소의 MCP와 A2A 패키지는 v1 EIP-712 소유자 승인 형식을 사용합니다. 파트너 HTTP API 적합성을 주장하는 것은 아닙니다.

## 5. 오류 코드

오류는 RFC 9457 형식입니다. 문구가 아니라 `code`로 처리하세요.

| 코드 | HTTP | 재시도 | 대응 |
| :--- | :--- | :--- | :--- |
| `MW3_INVALID_SCHEMA` | 400 | 아니요 | 형식을 고치거나 승인·요청·견적이 일치하는지 확인 |
| `MW3_INVALID_SIGNATURE` | 401 | 아니요 | 서명자와 서명 방식 확인 |
| `MW3_DOMAIN_MISMATCH` | 401 | 아니요 | 체인, 컨트랙트, 파트너 확인 |
| `MW3_UNAUTHORIZED_PARTNER` | 403 | 아니요 | 인증 정보와 `partnerId` 확인 |
| `MW3_OWNER_APPROVAL_REQUIRED` | 403 | 아니요 | 소유자에게 새 승인 요청 |
| `MW3_MANDATE_REVOKED` | 403 | 아니요 | 중단. 소유자만 새로 발급 가능 |
| `MW3_LIMIT_EXCEEDED` | 422 | 아니요 | 금액을 바꾸거나 한도 기간이 지날 때까지 대기 |
| `MW3_INSUFFICIENT_BALANCE` | 422 | 아니요 | 금액을 줄이거나 잔액 충전 |
| `MW3_INSUFFICIENT_LIQUIDITY` | 503 | 예 | 간격을 늘려 가며 재시도 |
| `MW3_QUOTE_EXPIRED` | 410 | 아니요 | 새 견적과 새 승인 |
| `MW3_APPROVAL_EXPIRED` | 410 | 아니요 | 다시 서명. 위임장 만료에도 사용 |
| `MW3_NONCE_REPLAY` | 409 | 아니요 | 이전 전환을 확인하고 필요하면 새 nonce 사용 |
| `MW3_IDEMPOTENCY_CONFLICT` | 409 | 아니요 | 원래 본문을 보내거나 새 키 사용 |
| `MW3_INVALID_STATE_TRANSITION` | 409 | 아니요 | 현재 상태 조회 |
| `MW3_NOT_FOUND` | 404 | 아니요 | 식별자 확인 |
| `MW3_RATE_LIMITED` | 429 | 예 | `Retry-After` 이후 재시도 |
| `MW3_SETTLEMENT_FAILED` | 502 | 예 | **재시도 전에 전환 상태부터 조회** |
| `MW3_PAYMENT_REQUIRED` | 402 | 예 | 정책 범위 안에서 결제 후 재요청 |

"재시도: 예"는 같은 `Idempotency-Key`로 다시 보내도 안전하다는 뜻이며, 결과가 달라진다는 보장은 아닙니다.

## 6. 적합성 레벨

| 레벨 | 범위 | 자동 검사 |
| :--- | :--- | :--- |
| 1. 핵심 파트너 API | 매니페스트, 잔액, 견적, 승인된 전환, 영수증, 오류 | 있음 |
| 2. 위임·웹훅·감사 | 위임장, 철회, 취소와 되돌리기, 웹훅, 감사 로그 | 일부 |
| 3. 온체인·에이전트 연결 | 컨트랙트의 EIP-712 승인 검증, MCP 또는 A2A | 없음 |

워크스페이스를 빌드한 뒤 `packages/conformance`에서 실행합니다.

```bash
pnpm conformance <url>
```

저장소 루트에서는 `pnpm --filter @mobile-web3/conformance conformance <url>`을 사용하세요. 실제로 전환을 실행하고 공개된 테스트 키로 서명하므로 **테스트 환경에서만** 실행해야 합니다. 통과했다고 해서 보안 감사나 인증을 받은 것은 아닙니다.

## 7. 연동 순서

1. `partnerId`, 체인, 컨트랙트, 인증 방식을 정하고 매니페스트를 공개합니다.
2. `userId`와 소유자 주소를 인증된 절차로 연결합니다. 전환 요청에 담긴 주소를 그대로 믿지 않습니다.
3. 레벨 1 엔드포인트를 구현합니다. [예제 파트너 서버](../../../examples/partner-server/README.md)를 참고하세요.
4. 잔액 보류, nonce, 견적, 전환 생성을 데이터베이스에서 원자적으로 처리합니다.
5. 적합성 검사를 실행하고, 건너뛴 항목은 직접 테스트합니다.
6. 필요하면 위임장, 철회, 웹훅, 감사 로그를 추가합니다.
7. [보안 문서](./SECURITY.md)의 배포 점검표를 확인합니다.
8. [규제 검토 문서](./COMPLIANCE.md)를 바탕으로 법률 전문가와 상의합니다. 이 문서는 법률 자문이 아닙니다.
