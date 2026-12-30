# 8. AI 비서 교체 인계

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

사용자가 AI 비서를 다른 비서로 바꿉니다. 연결된 앱 전체에서 기존 비서의 권한이 끝나야 하고, 새 비서는 사용자가 고른 권한만 받아야 합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 사용자가 실행한 사용자 지갑 | 연결된 앱의 기존 권한 목록 작성 |
| 승인자 | 사용자 | 권한 철회와 새 비서의 제한된 권한 승인 |
| 정산자 | 연결된 각 앱의 서버 | 변경을 반영하고 기존 비서의 인증 정보 비활성화 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 지갑의 권한 목록
    participant W as 사용자 승인
    participant S as 인계 조정자
    participant P as 연결된 앱
    R->>S: 기존 비서의 권한 목록 전달
    S->>W: 앱별 철회 내용과 새 권한 표시
    W->>S: 사용자가 인계 승인
    S->>P: 모든 앱에서 기존 위임, 미사용 승인, 인증 정보 철회
    S->>P: 모든 철회가 확인된 경우에만 새 권한 적용
    S->>W: 완료 또는 미완료 상태 보고
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

인계 조정자는 메시지만 전달합니다. 실제 구현에서는 지갑이 승인된 변경 사항을 연결된 각 앱에 직접 보낼 수도 있습니다.

## 소유자가 서명해야 하는 이유

비서는 자기 권한을 넓히거나 다른 비서에게 넘길 수 없어야 합니다. 기존 비서의 접근을 끊을 앱과 새 비서에게 허용할 요청은 사용자만 정합니다.

## 서버만으로 충분한 경우

두 비서가 한 서비스 안에서만 작동하여 데이터베이스 트랜잭션 하나로 권한을 바꾸고 세션을 종료할 수 있는 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 레벨 2에서 개별 위임장과 승인을 각각 소유자 서명으로 철회하고, 파트너마다 새 위임장을 따로 등록할 수 있습니다.

**확장이 필요한 것(proposed):** 여러 앱을 한 서명으로 처리하는 기능, 전환 이외의 권한, 앱 간 인계 조정은 제안 사항입니다. 지갑은 partnersHash에 해당하는 앱별 변경 목록 전체를 보여 줘야 합니다. 각 파트너는 받은 목록이 그 해시와 일치하고 자신이 대상인지 검증해야 합니다. 위임장 철회만으로 별도로 발급한 승인까지 철회된다고 가정하지 않도록 샘플은 미사용 승인도 철회합니다. 각 앱은 기존 비서의 접근 인증 정보도 비활성화합니다. 연결되지 않는 앱이 있으면 철회 상태를 유지하고 새 권한을 부여하지 않은 채 미완료 상태를 표시합니다. 이미 보류되거나 정산된 전환은 철회로 되돌릴 수 없습니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [v1.json](./v1.json): 기존 v1 견적, 승인, 위임장 또는 철회를 사용하는 관련 작업입니다.
- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "agent-handover-handover",
  "partnerId": "demo-reading-app",
  "messageType": "ProposedAgentHandover",
  "terms": {
    "handoverId": "demo-handover-001",
    "oldAgentId": "agent.old",
    "newAgentId": "agent.new",
    "partners": [
      {
        "partnerId": "demo-reading-app",
        "revokeMandateId": "0x27a381b3d123570c57b38b47d635329e262a8dca88953276a2f244c0b2c85249",
        "revokeApprovalIds": [
          "0xc3e2092826ae0773137f4a432fc0787f1e797aa1a7c000575100fac0586c13e3"
        ],
        "grantScopes": [
          "balance:read",
          "quote:request"
        ],
        "currency": "KRW",
        "maxPerRequest": "1000",
        "expiresAt": 1800604800
      },
      {
        "partnerId": "demo-content-app",
        "revokeMandateId": "0x05fea3420a570dc6e7cf01c711b028dc32ce85adbb0db9b581c4f3b11cc62d20",
        "revokeApprovalIds": [
          "0xc56fa5b0d1c8de44a37237136795fc96a719ec082311b3daa98176228e0f75ec"
        ],
        "grantScopes": [
          "balance:read",
          "quote:request"
        ],
        "currency": "KRW",
        "maxPerRequest": "1000",
        "expiresAt": 1800604800
      }
    ],
    "order": "revoke_all_before_grant_any"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x347689567b6946176a48421a6763a924b6f84512d35972b0672c158251ae36cc"
}
```

```json
{
  "types": {
    "EIP712Domain": [
      {
        "name": "name",
        "type": "string"
      },
      {
        "name": "version",
        "type": "string"
      },
      {
        "name": "chainId",
        "type": "uint256"
      },
      {
        "name": "verifyingContract",
        "type": "address"
      },
      {
        "name": "salt",
        "type": "bytes32"
      }
    ],
    "ProposedAgentHandover": [
      {
        "name": "quoteHash",
        "type": "bytes32"
      },
      {
        "name": "partnerIdHash",
        "type": "bytes32"
      },
      {
        "name": "signer",
        "type": "address"
      },
      {
        "name": "signerRole",
        "type": "string"
      },
      {
        "name": "handoverId",
        "type": "string"
      },
      {
        "name": "oldAgentId",
        "type": "string"
      },
      {
        "name": "newAgentId",
        "type": "string"
      },
      {
        "name": "partnersHash",
        "type": "bytes32"
      },
      {
        "name": "order",
        "type": "string"
      },
      {
        "name": "nonce",
        "type": "uint256"
      },
      {
        "name": "deadline",
        "type": "uint256"
      }
    ]
  },
  "primaryType": "ProposedAgentHandover",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d001",
    "salt": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8"
  },
  "message": {
    "quoteHash": "0x347689567b6946176a48421a6763a924b6f84512d35972b0672c158251ae36cc",
    "partnerIdHash": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "owner",
    "handoverId": "demo-handover-001",
    "oldAgentId": "agent.old",
    "newAgentId": "agent.new",
    "order": "revoke_all_before_grant_any",
    "partnersHash": "0x910bd800149c8cbb4b81cef6cfbb7caec1e3ac0a907607a472e44ece5504d334",
    "nonce": "1024",
    "deadline": 1800003600
  }
}
```

## 첫 실험

가상 파트너 3곳에 위임을 등록하고, 새 비서로 바꾸는 동안과 바꾼 뒤에 기존 비서의 모든 요청이 거부되는지 확인합니다.
