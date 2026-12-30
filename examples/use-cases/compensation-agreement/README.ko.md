# 2. 보상 합의서

[English](./README.md) · [전체 활용 사례](../README.ko.md)

> 설명을 위한 예시입니다. 실제 제휴나 서비스가 아니며, 법률 또는 규제 자문이 아닙니다.

## 문제

AI 고객센터가 배송 지연이나 서비스 장애에 대한 보상을 제안합니다. 고객과 회사는 합의한 내용에 대해 같은 기록을 가져야 합니다.

## 참여자

| 역할 | 참여자 | 하는 일 |
| :--- | :--- | :--- |
| 요청자 | AI 상담 에이전트 | 상담 건에 대한 보상안 제안 |
| 승인자 | 고객과 권한 있는 회사 담당자 | 같은 보상 조건에 각각 서명 |
| 정산자 | 회사의 보상 지급 서버 | 두 서명을 확인하고 보상 지급 |

## 제안 흐름

```mermaid
sequenceDiagram
    participant R as AI 상담
    participant W as 고객 지갑
    participant S as 보상 서버
    participant P as 회사 서명자
    R->>S: 보상안 작성
    S->>W: 고객에게 보상안 표시
    W->>S: 고객이 보상안에 서명
    P->>S: 회사 담당자가 같은 조건에 서명
    S->>W: 보상 지급 후 영수증 발급
```

위 그림은 제안하는 시나리오입니다. 정산은 기존 서버와 원화를 기본으로 하고 블록체인은 선택 사항입니다. 각 정산자는 실행 전에 예상 서명자, 도메인, 조건, 만료 시각, 미사용 nonce를 검증하고 하나라도 맞지 않으면 거부합니다.

## 소유자가 서명해야 하는 이유

상담 챗봇이 스스로 지급을 승인할 수 없어야 합니다. 양쪽이 합의 금액의 증거를 보관하므로 약속 내용에 대한 분쟁을 줄일 수 있습니다.

## 서버만으로 충분한 경우

한 회사가 소액의 정형화된 환불을 지급하고 고객이 그 회사 앱에서 수락하며, 제3자가 관여하는 분쟁이 드문 경우입니다.

## v1 지원 범위

**현재 v1에서 가능한 것:** 관련 기능으로는 전환에 대한 소유자 서명과 전환 상태 변경 후 파트너가 서명하는 영수증만 있습니다. 둘 다 이 합의를 표현하지 못합니다.

**확장이 필요한 것(proposed):** 두 당사자가 같은 제안 견적에 서명해야 합니다. 서버는 자체적으로 인증한 등록부에서 회사 서명자의 역할을 확인하고 그 서명자의 보상 한도를 검사합니다. 샘플은 다른 청구권을 포기하지 않는 조건입니다. 합의 조건이 바뀌면 양쪽이 다시 서명해야 합니다.

## 샘플

모든 샘플은 서명되지 않았습니다. 주소는 가상의 자리표시자이고, 시각은 1800000000부터 시작하는 고정 테스트 값입니다. 실제 서비스에 제출하지 마세요. [공통 샘플 설명](../README.ko.md#샘플-읽는-법)을 참고하세요.

- [proposed.json](./proposed.json): 전체 시나리오의 견적과 EIP-712 typed data이며 proposed로 표시했습니다.

첫 번째 제안 견적과 이에 해당하는 승인 데이터는 다음과 같습니다.

```json
{
  "status": "proposed",
  "quoteId": "compensation-agreement-agreement",
  "partnerId": "demo-shop-app",
  "messageType": "ProposedCompensationAgreement",
  "terms": {
    "caseId": "demo-support-001",
    "remedy": "krw_refund",
    "currency": "KRW",
    "amount": "5000",
    "recipient": "0x000000000000000000000000000000000000a001",
    "waivesOtherClaims": false
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x0cb93f8d073d3cbac8aea3a7d6849464075e4a092f895f7b7168cf7da53b96ee"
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
    "ProposedCompensationAgreement": [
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
        "name": "caseId",
        "type": "string"
      },
      {
        "name": "remedy",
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
        "name": "waivesOtherClaims",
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
  "primaryType": "ProposedCompensationAgreement",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d003",
    "salt": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff"
  },
  "message": {
    "quoteHash": "0x0cb93f8d073d3cbac8aea3a7d6849464075e4a092f895f7b7168cf7da53b96ee",
    "partnerIdHash": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "customer",
    "caseId": "demo-support-001",
    "remedy": "krw_refund",
    "currency": "KRW",
    "amount": "5000",
    "recipient": "0x000000000000000000000000000000000000a001",
    "waivesOtherClaims": false,
    "nonce": "1005",
    "deadline": 1800003600
  }
}
```

## 첫 실험

가상의 장애 사례 20건에 대해 양쪽이 서명한 기록을 만들고 분쟁 내용을 재구성하는 시간을 측정합니다.
