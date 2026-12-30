# 1. 탈퇴할 때 잔액 처리 견적서

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

앱을 탈퇴하는 사용자에게 남은 잔액이 있습니다. 사용자는 환불, 제휴 앱으로 이전, 기부 중 하나를 골라야 합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | 탈퇴할 앱 또는 사용자의 에이전트 | 세 가지 대안 견적을 제시 |
| 승인자 | 계정 소유자 | 한 가지를 골라 서명 |
| 정산자 | 발행 앱 서버와 필요한 경우 수령 앱 | 잔액을 지급하거나 이전하고 계정 종료 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as 계정 탈퇴 앱
    participant W as 사용자 지갑
    participant S as 발행사 서버
    participant P as 환불·이전·기부 수령 측
    R->>S: 남은 잔액 처리안 요청
    S->>W: 환불, 이전, 기부 견적 표시
    W->>S: 소유자가 선택한 견적 하나에 서명
    S->>P: 선택한 방식으로 정산하고 필요하면 수령 측에 알림
    S->>W: 정산 후 계정을 종료하고 영수증 발급
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

탈퇴를 처리하는 앱이나 에이전트가 잔액의 목적지를 바꾸지 못해야 합니다. 받는 앱도 사용자가 어떤 이전에 동의했는지 직접 검증할 수 있습니다.

## 서버만으로 충분한 경우

소유자가 같은 앱에서 직접 탈퇴하고 이미 확인된 계좌로 환불받으며, 다른 회사에 동의 증명을 줄 필요가 없는 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 남은 포인트를 소유자에게 OKRW로 보내는 선택적 전환만 가능합니다.

**확장이 필요한 것(proposed):** 원화 환불, 앱 간 포인트 이전, 기부 동의, 계정 종료에는 새 메시지 타입이 필요합니다. 제안 견적 세 개는 서로 대안입니다. 서버는 하나의 closureId에 대해 하나만 수락하고 이후 선택은 거부해야 합니다. 정산이 성공한 뒤에만 계정을 종료하며, 결과를 모르면 대사한 뒤에 재시도합니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [v1.json](./v1.json): 기존 v1 견적, 승인, 위임장 또는 철회를 사용하는 관련 작업입니다.
- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "account-closure-refund",
  "partnerId": "demo-reading-app",
  "messageType": "ProposedAccountClosure",
  "terms": {
    "closureId": "demo-closure-001",
    "disposition": "refund",
    "currency": "KRW",
    "amount": "1200",
    "destination": "demo-refund-account-reference",
    "recipient": "0x000000000000000000000000000000000000a001",
    "closeAccountAfterSettlement": true
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x3c9aeb11c93bd0df4c504518af303b2cc47a1565cdb75d6eab22f524306db9b0"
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
    "ProposedAccountClosure": [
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
        "name": "closureId",
        "type": "string"
      },
      {
        "name": "disposition",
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
        "name": "destination",
        "type": "string"
      },
      {
        "name": "recipient",
        "type": "address"
      },
      {
        "name": "closeAccountAfterSettlement",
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
  "primaryType": "ProposedAccountClosure",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d001",
    "salt": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8"
  },
  "message": {
    "quoteHash": "0x3c9aeb11c93bd0df4c504518af303b2cc47a1565cdb75d6eab22f524306db9b0",
    "partnerIdHash": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "owner",
    "closureId": "demo-closure-001",
    "disposition": "refund",
    "currency": "KRW",
    "amount": "1200",
    "destination": "demo-refund-account-reference",
    "recipient": "0x000000000000000000000000000000000000a001",
    "closeAccountAfterSettlement": true,
    "nonce": "1002",
    "deadline": 1800003600
  }
}
```

## 첫 실험

가상 앱 두 개로 탈퇴 후 이전 흐름을 만들고, 사용자 10명을 대상으로 기존 탈퇴 화면과 완료율을 비교합니다.
