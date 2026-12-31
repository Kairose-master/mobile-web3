# 아키텍처

App2App은 화면 자동화가 아니라 타입이 정해진 호출로 가치를 이동합니다. `PartnerValueApp`은 포인트 원장과 전환 조건을 관리합니다. `ConversionCoordinator`는 저장된 견적을 정책 검증, 정산, 영수증과 연결합니다. 소유자 서명기는 에이전트의 신뢰 경계 밖에서 실행합니다.

## 구성 요소

```mermaid
flowchart TB
  A[에이전트 또는 호스트] --> M[MCP 서버]
  A --> B[A2A 바인딩]
  A --> K[MeshKit 어댑터]
  K --> H[파트너 HTTP 서버]
  I[iOS MW3 Partner] --> H
  I -. 선택적 서명 호출 .-> K
  I <-->|견적과 승인| W[iOS MW3 Wallet]
  A <-->|견적과 승인| O[별도 소유자 서명기]
  M --> C[전환 코디네이터]
  B -->|설정된 핸들러| C
  H --> C
  C --> P[파트너 포인트 원장]
  C --> L[정책 및 승인 검증기]
  C --> S[정산기]
  S --> X[로컬 시뮬레이터]
  S --> Y[Anvil 또는 Maroo 테스트넷 풀]
```

연동 경로마다 런타임이 다릅니다. 기본 MCP 서버는 정산을 시뮬레이션하고, A2A에서 실제로 가치를 이동하려면 핸들러를 연결해야 하며, MeshKit은 파트너 HTTP 서버에 요청을 전달합니다. iOS에서는 MW3 Wallet이 소유자 서명기이며, LLM 에이전트 데모와 스크립트로 구동하는 두 앱 데모는 별개입니다. Ed25519는 전송 또는 영수증을 인증하며 소유자 승인을 대신하지 않습니다.

## 출금: 견적에서 정산까지

```mermaid
sequenceDiagram
  actor A as 에이전트
  participant C as 파트너와 코디네이터
  actor O as 소유자 서명기
  participant P as OkrwConversionPool
  A->>C: 견적 요청
  C-->>A: 정확한 견적과 승인 데이터
  A->>O: 견적 제시
  alt 소유자가 거절
    O-->>A: 승인 없음, 정산 없음
  else 소유자가 승인
    O-->>A: 서명된 v1 EIP-712 OwnerApproval
    A->>C: 승인과 멱등성 키 제출
    C->>C: 저장된 견적, 정책, 한도, 만료, 재사용 확인
    alt 검증 실패
      C-->>A: 요청 거부, 지급 없음
    else 검증 통과
      C->>C: 포인트 보류
      C->>P: 코디네이터가 서명된 승인 제출
      P->>P: 서명, 논스, 전환 ID, 풀 한도 검증
      P-->>C: 성공 시 서명에 명시된 수취인에게 지급
      C-->>A: 보류 포인트 차감 확정과 서명 영수증 반환
      Note over C,P: 같은 승인으로 두 번 지급할 수 없음. 동일한 멱등 요청은 기존 결과를 반환할 수 있음.
    end
  end
```

정산 실패가 확인되면 보류 포인트를 돌려줄 수 있습니다. 정산 여부가 불명확하면 자동 환불하지 말고 결과를 대조해야 합니다. 입금은 앱 풀에 OKRW를 지불하고 기본 포인트와 앱 내 전용 보너스를 적립합니다. 에스크로를 사용했다면 적립 결과에 따라 에스크로를 해제하거나 환불합니다. Maroo 테스트넷 파트너 서버는 출금만 지원하며 전환을 되돌리지 못합니다.

[한국어 아키텍처 원문](https://github.com/Kairose-master/mobile-web3/blob/main/docs/architecture.ko.md) · [영어 원문](https://github.com/Kairose-master/mobile-web3/blob/main/docs/architecture.md) · [v1 명세](https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md)
