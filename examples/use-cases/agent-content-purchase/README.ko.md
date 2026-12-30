# 3. 에이전트 구매 사용권

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

학습 에이전트가 책의 한 장이나 강의 한 회를 사려고 합니다. 소유자는 가격과 콘텐츠 사용 범위를 함께 승인해야 합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 학습 에이전트 | 콘텐츠를 찾고 구매 견적 요청 |
| 승인자 | 비용을 내는 사용자 | 가격, 콘텐츠, 사용 범위 승인 |
| 정산자 | 출판사 또는 강의 플랫폼 서버 | 원화로 결제하고 이용 권한 부여 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 학습 에이전트
    participant W as 소유자 지갑
    participant S as 출판사 서버
    participant P as 원화 결제사
    R->>S: 책 한 장의 견적 요청
    S->>W: 가격과 사용 범위 표시
    W->>S: 소유자가 가격과 사용 범위에 서명
    S->>P: 승인한 원화 금액 결제
    S->>R: 이용 권한과 영수증 제공, AI 입력은 계속 금지
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

콘텐츠를 고르는 에이전트와 돈을 내는 사람이 다릅니다. 구매한 글을 에이전트의 모델 입력으로 쓸 수 있는지는 소유자가 결정해야 하며, 일반적인 예산만으로는 이 선택을 표현할 수 없습니다.

## 서버만으로 충분한 경우

사용자가 한 플랫폼에서 콘텐츠를 직접 구매하거나, 매번 승인하면 피로해질 만큼 소액 구매가 잦은 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 일반적인 원칙과 전달 방식만 참고할 수 있습니다. v1에는 콘텐츠 사용권 메시지가 없으며, 기존 x402 데모는 소유자 승인과 분리되어 있습니다.

**확장이 필요한 것(proposed):** 구매 메시지는 콘텐츠 식별자, 원화 가격, 사용권을 함께 묶어야 합니다. 이 샘플에서 사용자는 30일 동안 해당 장을 읽을 수 있지만, 에이전트가 모델에 입력하거나 재배포할 수는 없습니다. 플랫폼이 이 조건을 적용해야 합니다. 서명은 동의를 기록할 뿐이며, 이미 콘텐츠를 받은 사람의 복제를 기술적으로 막지는 못합니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "agent-content-purchase-chapter",
  "partnerId": "demo-reading-app",
  "messageType": "ProposedContentPurchase",
  "terms": {
    "contentId": "demo-book-001/chapter-03",
    "currency": "KRW",
    "amount": "1500",
    "recipient": "0x000000000000000000000000000000000000c002",
    "agentId": "agent.demo",
    "usage": "read_only",
    "allowAiInput": false,
    "allowRedistribution": false,
    "accessExpiresAt": 1802592000
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x0901c473ab48aae7a08714e09c846b0428a565c0e1058cc808deaa2e2d298aa8"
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
    "ProposedContentPurchase": [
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
        "name": "contentId",
        "type": "string"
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
        "name": "recipient",
        "type": "address"
      },
      {
        "name": "agentId",
        "type": "string"
      },
      {
        "name": "usage",
        "type": "string"
      },
      {
        "name": "allowAiInput",
        "type": "bool"
      },
      {
        "name": "allowRedistribution",
        "type": "bool"
      },
      {
        "name": "accessExpiresAt",
        "type": "uint256"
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
  "primaryType": "ProposedContentPurchase",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d001",
    "salt": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8"
  },
  "message": {
    "quoteHash": "0x0901c473ab48aae7a08714e09c846b0428a565c0e1058cc808deaa2e2d298aa8",
    "partnerIdHash": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "owner",
    "contentId": "demo-book-001/chapter-03",
    "currency": "KRW",
    "amount": "1500",
    "recipient": "0x000000000000000000000000000000000000c002",
    "agentId": "agent.demo",
    "usage": "read_only",
    "allowAiInput": false,
    "allowRedistribution": false,
    "accessExpiresAt": 1802592000,
    "nonce": "1007",
    "deadline": 1800003600
  }
}
```

## 첫 실험

시험용 전자책 3권에 x402 결제와 소유자 승인을 연결하고 승인 없는 결제가 막히는지 확인합니다.
