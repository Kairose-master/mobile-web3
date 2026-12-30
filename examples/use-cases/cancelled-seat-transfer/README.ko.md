# 5. 취소석 넘기기

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

예약자가 강의나 공연에 참석할 수 없습니다. 대기자는 주최자가 정하거나 제한한 가격으로 그 자리를 받을 수 있습니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 주최자의 예약 앱 | 다음 대기자를 찾고 공통 조건 작성 |
| 승인자 | 현재 예약자와 대기자 | 같은 예약, 좌석, 가격에 서명 |
| 정산자 | 주최자의 예약 서버와 결제사 | 양도 규칙을 확인하고 결제 후 좌석 변경 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 예약 앱
    participant W as 예약자와 대기자의 지갑
    participant S as 예약 서버
    participant P as 결제사
    R->>S: 취소된 예약을 대기자에게 제안
    S->>W: 양쪽에게 같은 좌석과 정해진 가격 표시
    W->>S: 예약자와 대기자가 각각 서명
    S->>P: 주최자 규칙을 확인하고 두 서명이 유효하면 정산
    S->>W: 예약을 한 번만 넘기고 영수증 발급
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

예약자나 중개자가 좌석을 다른 사람에게 돌리거나 합의보다 많은 금액을 청구하면 안 됩니다. 주최자는 양쪽이 같은 양도에 동의했다는 증거가 필요합니다.

## 서버만으로 충분한 경우

사용자가 단순 취소하면 주최자가 환불하고 다음 대기자에게 배정하는 경우입니다. 일반적으로 한 플랫폼 안에서 처리하는 흐름입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 대기자가 예약자에게 OKRW를 보내는 데 쓸 수 있는 독립적인 포인트 전환만 가능합니다. 예약을 식별하거나 이전하지는 않습니다.

**확장이 필요한 것(proposed):** 양쪽 서명, 예약 조건, 주최자 승인은 제안 사항입니다. 주최자는 규칙상 허용된 양도만 받고, 정가를 넘는 가격을 거부하며, 대기자 자격을 확인합니다. 중복 양도를 막으려면 원래 예약을 원자적으로 양도 완료 처리해야 합니다. 결제나 양도가 실패했을 때의 복구 절차도 필요합니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [v1.json](./v1.json): 기존 v1 견적, 승인, 위임장 또는 철회를 사용하는 관련 작업입니다.
- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "cancelled-seat-transfer-seat",
  "partnerId": "demo-content-app",
  "messageType": "ProposedSeatTransfer",
  "terms": {
    "eventId": "demo-lecture-001",
    "reservationId": "demo-reservation-001",
    "seatId": "B-12",
    "currency": "KRW",
    "amount": "15000",
    "facePrice": "15000",
    "seller": "0x000000000000000000000000000000000000a001",
    "buyer": "0x000000000000000000000000000000000000a002",
    "organizerApprovalRequired": true
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x3516f3c5af0faa045c5a5c74c19b4027c7031143fcf972de8b7c8390b715c972"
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
    "ProposedSeatTransfer": [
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
        "name": "reservationId",
        "type": "string"
      },
      {
        "name": "seatId",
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
        "name": "facePrice",
        "type": "uint256"
      },
      {
        "name": "seller",
        "type": "address"
      },
      {
        "name": "buyer",
        "type": "address"
      },
      {
        "name": "organizerApprovalRequired",
        "type": "bool"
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
  "primaryType": "ProposedSeatTransfer",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d002",
    "salt": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82"
  },
  "message": {
    "quoteHash": "0x3516f3c5af0faa045c5a5c74c19b4027c7031143fcf972de8b7c8390b715c972",
    "partnerIdHash": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "seller",
    "eventId": "demo-lecture-001",
    "reservationId": "demo-reservation-001",
    "seatId": "B-12",
    "currency": "KRW",
    "amount": "15000",
    "facePrice": "15000",
    "seller": "0x000000000000000000000000000000000000a001",
    "buyer": "0x000000000000000000000000000000000000a002",
    "organizerApprovalRequired": true,
    "nonce": "1012",
    "deadline": 1800003600
  }
}
```

## 첫 실험

무료 모임 예약 20석으로 양도와 중복 양도 차단을 시험합니다.
