# 6. 각자 분담 정산

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

여행이나 회식 비용을 한 사람이 결제했습니다. 에이전트가 영수증을 나누고, 나머지 참가자는 각자 자기 몫만 승인합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 정산 에이전트 또는 먼저 결제한 사람 | 영수증을 개인별 몫으로 분할 |
| 승인자 | 각 참가자 | 자기 금액과 돈을 받을 사람 승인 |
| 정산자 | 결제사 또는 정산 주체의 서버 | 승인한 몫만 각각 송금 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 정산 에이전트
    participant W as 참가자 지갑
    participant S as 정산 서버
    participant P as 원화 결제사
    R->>S: 공동 영수증의 분담안 전송
    S->>W: 참가자마다 자기 몫과 수령인 표시
    W->>S: 각 참가자가 자기 몫 승인 또는 이의 제기
    S->>P: 승인한 몫을 먼저 결제한 사람에게 송금
    S->>W: 개인별 영수증 제공, 이의가 있는 몫은 미결제 유지
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

승인 후에는 결제한 사람이나 에이전트가 다른 사람의 분담액이나 수령인을 바꿀 수 없어야 합니다. 한 참가자가 다른 참가자의 부담액을 승인할 수도 없습니다.

## 서버만으로 충분한 경우

친구 몇 명이 평소 쓰는 메신저나 은행 앱으로 소액을 나누고 별도의 승인 기록이 필요하지 않은 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 먼저 결제한 사람의 주소로 보내는 독립적인 포인트 전환만 가능합니다. 영수증이나 품목은 서명 내용에 포함되지 않습니다.

**확장이 필요한 것(proposed):** 원화 송금과 영수증별 승인은 제안 사항입니다. Alice가 30,000원을 결제했고 그중 자기 몫은 10,000원입니다. Bob과 Carol은 각각 12,000원과 8,000원만 승인합니다. 분담은 서로 독립적이므로 한 사람이 이의를 제기해도 다른 사람의 정산을 막지 않습니다. 지갑은 참가자가 해시에 해당하는 영수증을 확인할 수 있게 해야 합니다. 샘플에는 이를 위해 가상 영수증을 넣었지만, 실제 영수증은 비공개로 두고 필요한 범위에서만 공유해야 합니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [v1.json](./v1.json): 기존 v1 견적, 승인, 위임장 또는 철회를 사용하는 관련 작업입니다.
- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "split-bill-bob",
  "partnerId": "demo-shop-app",
  "messageType": "ProposedSplitBill",
  "terms": {
    "receiptId": "demo-dinner-001",
    "receiptHash": "0x5883e5b1ff48015e2a210c7a6cce652be5c63e872a3a599e29203e9f73e2755d",
    "totalAmount": "30000",
    "lineItems": [
      "meal-set-and-drink"
    ],
    "currency": "KRW",
    "amount": "12000",
    "recipient": "0x000000000000000000000000000000000000a001"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0xbe3253bbfc029009a411250e97cd3dd78603a18f2f83e773c6bedc50c7b9e098"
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
    "ProposedSplitBill": [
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
        "name": "receiptId",
        "type": "string"
      },
      {
        "name": "receiptHash",
        "type": "bytes32"
      },
      {
        "name": "totalAmount",
        "type": "uint256"
      },
      {
        "name": "lineItems",
        "type": "string[]"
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
        "name": "nonce",
        "type": "uint256"
      },
      {
        "name": "deadline",
        "type": "uint256"
      }
    ]
  },
  "primaryType": "ProposedSplitBill",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d003",
    "salt": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff"
  },
  "message": {
    "quoteHash": "0xbe3253bbfc029009a411250e97cd3dd78603a18f2f83e773c6bedc50c7b9e098",
    "partnerIdHash": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff",
    "signer": "0x000000000000000000000000000000000000a002",
    "signerRole": "participant",
    "receiptId": "demo-dinner-001",
    "receiptHash": "0x5883e5b1ff48015e2a210c7a6cce652be5c63e872a3a599e29203e9f73e2755d",
    "totalAmount": "30000",
    "lineItems": [
      "meal-set-and-drink"
    ],
    "currency": "KRW",
    "amount": "12000",
    "recipient": "0x000000000000000000000000000000000000a001",
    "nonce": "1015",
    "deadline": 1800003600
  }
}
```

## 첫 실험

영수증 5장을 4명이 나눠 승인하고, 메신저로 정산할 때와 이의 제기 수를 비교합니다.
