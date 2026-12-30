# 7. 현장 참여 보상

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

박람회나 교육 현장에서 참가자가 보상을 받으며 일부 정보를 제공합니다. 참가자는 어떤 정보를 누구에게 얼마나 오래 제공하는지 확인해야 합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 부스 또는 강의 앱 | QR 체크인 등으로 참여 기록 |
| 승인자 | 참가자 | 정보 제공과 보상을 함께 승인 |
| 정산자 | 주최자 또는 스폰서 서버 | 참여를 확인하고 합의한 정보만 저장한 뒤 보상 지급 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 행사 앱
    participant W as 참가자 지갑
    participant S as 주최자 서버
    participant P as 명시한 정보 수령자
    R->>S: 참여를 기록하고 보상안 요청
    S->>W: 제공 정보, 목적, 보관 기간, 보상 표시
    W->>S: 참가자가 승인하거나 거절
    S->>P: 명시한 수령자에게 승인한 정보만 전달
    S->>W: 보상을 한 번만 지급하고 영수증 발급
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

행사에 참석했다는 사실만으로 연락처 제공이나 마케팅 수신에 동의한 것은 아닙니다. 참가자가 공개 범위를 정하고, 스폰서는 해당 참여에 대한 동의인지 확인할 수 있습니다.

## 서버만으로 충분한 경우

행사 주최자 하나가 체크인과 보상을 처리하고 개인정보가 조직 밖으로 나가지 않으며, 일반 동의 화면으로 충분한 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 정보 제공 동의나 보상 발행을 직접 지원하지 않습니다. 철회로 사용하지 않은 v1 전환 승인을 무효화할 수는 있지만, 이미 제공한 개인정보가 삭제되지는 않습니다.

**확장이 필요한 것(proposed):** 정보 제공 동의, 항목별 공개, 보관 기간, 보상 발행은 제안 사항입니다. 샘플에는 항목 이름만 있고 개인정보 값은 없습니다. 참가자는 거절할 수 있습니다. 이미 받은 쪽의 정보는 이전 서명만으로 되돌릴 수 없으므로 동의 철회와 삭제 절차가 별도로 필요합니다. 개인정보나 이를 식별할 수 있는 해시를 공개 체인에 올리지 마세요.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "event-participation-reward-participation",
  "partnerId": "demo-content-app",
  "messageType": "ProposedParticipationReward",
  "terms": {
    "eventId": "demo-expo-001",
    "participationId": "demo-participation-001",
    "sharedFields": [
      "displayName"
    ],
    "dataRecipient": "0x000000000000000000000000000000000000c001",
    "purpose": "issue_session_certificate",
    "retentionDays": "7",
    "marketingConsent": false,
    "currency": "DEMO",
    "amount": "200",
    "rewardRecipient": "0x000000000000000000000000000000000000a001"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x937783ab756c330c8fc7f7f118456a9cc3d69208d3d524f05b66ef927804efcb"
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
    "ProposedParticipationReward": [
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
        "name": "eventId",
        "type": "string"
      },
      {
        "name": "participationId",
        "type": "string"
      },
      {
        "name": "sharedFields",
        "type": "string[]"
      },
      {
        "name": "dataRecipient",
        "type": "address"
      },
      {
        "name": "purpose",
        "type": "string"
      },
      {
        "name": "retentionDays",
        "type": "uint256"
      },
      {
        "name": "marketingConsent",
        "type": "bool"
      },
      {
        "name": "currency",
        "type": "string"
      },
      {
        "name": "amount",
        "type": "uint256"
      },
      {
        "name": "rewardRecipient",
        "type": "address"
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
  "primaryType": "ProposedParticipationReward",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d002",
    "salt": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82"
  },
  "message": {
    "quoteHash": "0x937783ab756c330c8fc7f7f118456a9cc3d69208d3d524f05b66ef927804efcb",
    "partnerIdHash": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "participant",
    "eventId": "demo-expo-001",
    "participationId": "demo-participation-001",
    "sharedFields": [
      "displayName"
    ],
    "dataRecipient": "0x000000000000000000000000000000000000c001",
    "purpose": "issue_session_certificate",
    "retentionDays": "7",
    "marketingConsent": false,
    "currency": "DEMO",
    "amount": "200",
    "rewardRecipient": "0x000000000000000000000000000000000000a001",
    "nonce": "1017",
    "deadline": 1800003600
  }
}
```

## 첫 실험

사내 세미나에서 QR 참여 확인과 비현금 보상을 운영하고 참가자가 정보 제공을 얼마나 거절하는지 확인합니다.
