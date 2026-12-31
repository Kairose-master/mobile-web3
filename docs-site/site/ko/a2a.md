# A2A 바인딩

`@mobile-web3/a2a`는 `@a2a-js/sdk`의 JSON-RPC를 통해 에이전트끼리 견적과 전환을 요청하게 합니다. 에이전트 카드는 `app2app.quote`, `app2app.convert` 스킬을 공개합니다. `A2AConversionClient`는 카드를 조회하고 `quote`, `convert`, `getTask`, `cancelTask`를 제공합니다.

## 신뢰 경계 설정

| 설정 | 역할 |
| --- | --- |
| `trustedSenders` | 에이전트의 Ed25519 공개 키를 고정합니다. 없으면 올바른 서명만 있으면 모든 에이전트를 허용합니다. `ReplayGuard`는 오래된 타임스탬프와 중복 요청 논스를 거부합니다. |
| `trustedOwnerAddress` | 전환을 승인할 소유자의 EVM 주소를 고정합니다. 견적에는 필요 없습니다. v1 EIP-712 `OwnerApproval`을 `input.approvalToken`에 담습니다. |
| `approvalDeployment` | 실제 배포의 `chainId`와 `verifyingContract`를 지정합니다. 기본값은 오프체인 시뮬레이션 전용 도메인입니다. |
| `handlers.verifyApproval` | 인증된 발신자와 저장된 견적, 수취인, 방향, 금액을 대조합니다. 모두 일치할 때만 true를 반환하세요. |
| `handlers.quote` / `handlers.convert` | 파트너를 연결합니다. 기본 핸들러는 1:1 견적과 시뮬레이션 결과를 반환할 뿐 가치를 이동하지 않습니다. |

`ConversionCoordinator`를 쓰는 경우에는 훅에서 코디네이터용 논스를 소비하지 말고 검증만 한 뒤, `handlers.convert`에서 같은 승인을 전달해 코디네이터가 논스를 소비하도록 합니다. 독립 구현에서는 훅에서 소비해도 됩니다. 발신자별 분당 한도의 기본값은 `maxOkrwPerConversion`의 세 배입니다. 태스크, 한도 및 재사용 방지 상태는 인스턴스에만 저장되므로 재시작이나 다중 인스턴스 환경에는 배포 전체에 적용되는 논스 소비가 필요합니다.

전송 서명은 결제 승인이 아닙니다. 로컬 클라이언트·서버 예제는 [패키지 README](https://github.com/Kairose-master/mobile-web3/blob/main/packages/a2a/README.md), 내보내는 타입은 [API 레퍼런스 (영어)](/api/)를 참고하세요.
