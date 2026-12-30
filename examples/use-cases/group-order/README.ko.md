# 4. 조건부 단체 주문

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

동문회나 동아리가 기념품을 주문합니다. 기한까지 최소 인원이 모였을 때만 주문이 진행되어야 합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 모임의 총무 | 주문을 만들고 참가자 모집 |
| 승인자 | 각 참가자 | 자기 품목, 가격, 공통 조건만 승인 |
| 정산자 | 판매자 서버와 원화 결제사 | 전체 주문을 확정하거나 모두 취소 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 총무
    participant W as 참가자 지갑
    participant S as 판매자 서버
    participant P as 원화 결제사
    R->>S: 최소 3명 조건으로 주문 생성
    S->>W: 참가자별 품목과 가격 표시
    W->>S: 각 참가자가 자기 조건에 서명
    S->>P: 기한까지 서로 다른 참가자 3명 이상이 서명하면 전체 결제
    S->>W: 미달이면 결제 없이 취소하고 결과 영수증 제공
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

총무가 개인 계좌로 돈을 모으거나 참가자의 가격을 바꾸지 않아야 합니다. 각 참가자는 자신이 서명한 품목과 가격에만 동의합니다.

## 서버만으로 충분한 경우

총무가 간단한 참석 의사만 받거나, 신뢰하는 플랫폼 하나가 전체 주문을 운영하고 참가자에게 별도로 검증할 수 있는 증거가 필요하지 않은 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 서로 독립적인 포인트의 OKRW 전환만 가능합니다. 각 전환은 따로 정산됩니다.

**확장이 필요한 것(proposed):** 조건에 따른 확정, 중복 없는 참가자 집계, 원화 결제, 더 긴 승인 기간은 제안 사항입니다. v1 견적의 유효 시간은 최대 3,600초입니다. 샘플에는 필요한 3명 중 2명만 있으므로 아직 대기 상태입니다. 판매자는 인증된 참가자를 중복 없이 세고, 같은 참가자의 중복 주문을 거부하며, 가격이나 조건이 바뀌면 새 서명을 받아야 합니다. 일부 결제가 실패하면 대사와 환불이 필요합니다. 서명만으로 여러 원화 결제가 원자적으로 처리되지는 않습니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [v1.json](./v1.json): 기존 v1 견적, 승인, 위임장 또는 철회를 사용하는 관련 작업입니다.
- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "group-order-alice",
  "partnerId": "demo-shop-app",
  "messageType": "ProposedGroupOrder",
  "terms": {
    "orderId": "demo-group-001",
    "itemId": "demo-hoodie-m",
    "quantity": "1",
    "currency": "KRW",
    "amount": "20000",
    "recipient": "0x000000000000000000000000000000000000c001",
    "minimumParticipants": "3",
    "confirmationDeadline": 1800259200,
    "onFailure": "cancel_without_charge"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800259200,
  "quoteHash": "0xfbbd2c486fd35ba633d7bf72543fcd036500d177bc44e4ccda004f70d6627904"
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
    "ProposedGroupOrder": [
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
        "name": "orderId",
        "type": "string"
      },
      {
        "name": "itemId",
        "type": "string"
      },
      {
        "name": "quantity",
        "type": "uint256"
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
        "name": "minimumParticipants",
        "type": "uint256"
      },
      {
        "name": "confirmationDeadline",
        "type": "uint256"
      },
      {
        "name": "onFailure",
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
  "primaryType": "ProposedGroupOrder",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d003",
    "salt": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff"
  },
  "message": {
    "quoteHash": "0xfbbd2c486fd35ba633d7bf72543fcd036500d177bc44e4ccda004f70d6627904",
    "partnerIdHash": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "participant",
    "orderId": "demo-group-001",
    "itemId": "demo-hoodie-m",
    "quantity": "1",
    "currency": "KRW",
    "amount": "20000",
    "recipient": "0x000000000000000000000000000000000000c001",
    "minimumParticipants": "3",
    "confirmationDeadline": 1800259200,
    "onFailure": "cancel_without_charge",
    "nonce": "1009",
    "deadline": 1800259200
  }
}
```

## 첫 실험

행사에 참가하는 10명에게 결제 없이 서약 서명만 받아 시험합니다.
