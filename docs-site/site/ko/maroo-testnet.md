# Maroo 테스트넷

::: warning 테스트넷 전용
아래 값은 2026년 12월 30일 초기화 이후의 기록이며 실시간 상태를 확인한 것이 아닙니다. 다시 초기화되면 배포가 사라질 수 있습니다. 외부 감사를 받지 않은 독립 프로토타입으로 Maroo와 제휴 관계가 없습니다. 실제 자금을 사용하지 마세요.
:::

| 항목 | 기록된 값 |
| --- | --- |
| EVM 체인 ID | `4100101` (`0x3e9005`) |
| Cosmos 체인 ID | `maroo-testnet-2` |
| RPC | <https://rpc-testnet.maroo.io> |
| 탐색기 | <https://explorer-testnet.maroo.io> |
| 파우셋 | <https://faucet.maroo.io> (지갑 연결 및 reCAPTCHA 필요) |
| 네이티브 코인 | tOKRW, 소수점 18자리, ERC-20 아님 |
| 현재 기본 풀 | [0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) |
| 교체된 수정 전 풀 | [0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd) |
| 이전 기본 풀 | [0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) |
| 폐기된 풀 | [0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732) |

## 각 풀의 검증 기록

현재 `OkrwConversionPool`은 `e7e1287`(PR #17)에서 배포되었고 소스 검증을 마쳤습니다. 파트너별 온체인 소유자 등록을 요구하며 ERC-1271 스마트 지갑 승인을 지원합니다. 인바운드 에스크로 키는 납부자와 전환 ID로 구성합니다. [배포 기록](https://github.com/Kairose-master/mobile-web3/blob/main/docs/deployments/maroo-testnet.md)에는 등록된 소유자의 정산, 재사용 및 미등록 소유자 요청 거부, 인바운드 예치 권한 검사와 지급 및 환불, 별도의 iOS LLM 에이전트 정산 및 재사용 거부가 포함됩니다.

교체된 수정 전 풀은 소유자 레지스트리와 ERC-1271을 지원했지만 인바운드 에스크로 키로 전환 ID만 사용했습니다. 더 오래된 풀은 EOA 승인만 받았고 소유자 레지스트리가 없었습니다. 12월 30일과 31일의 해당 풀 스크립트 실행은 이후 배포된 풀의 실행 기록과 별개입니다. 12월 31일 재실행에서는 소유자가 승인한 정산이 블록 74632에서 성공했고([`0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b)), 같은 승인을 다시 제출한 트랜잭션은 블록 74634에서 되돌려졌습니다([`0x6e44c68e9a6abd060dfec968296f23bc6276f6b6d96c137ed23f4b41e6d7085c`](https://explorer-testnet.maroo.io/tx/0x6e44c68e9a6abd060dfec968296f23bc6276f6b6d96c137ed23f4b41e6d7085c)). 이 스크립트는 iOS 앱을 실행하지 않았습니다. 폐기된 풀에는 서명 없는 `settle` 함수가 있으므로 사용하거나 자금을 넣지 마세요. 기록된 iOS 앱 간 정산, 레벨 1 적합성 검사, MeshKit 실행은 현재 풀이 아닌 폐기된 풀에서 이루어졌습니다.

## 읽기 전용 네트워크 확인

의존성을 설치한 저장소 루트에서 실행합니다.

```bash
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
```

키 없이 네트워크를 조회하며 트랜잭션을 보내지 않습니다. 배포된 풀의 정산 동작을 검사하는 명령은 아닙니다. 초기화 전 체인 `450815`에서 얻은 결과는 `4100101`에는 적용되지 않습니다.

## 읽기 전용과 서명 작업 분리

트랜잭션 스크립트는 저장소 밖의 `~/.mobile-web3/maroo-testnet.env`에서 키를 읽습니다. 이 파일을 커밋하거나 공유하지 마세요. 배포 및 정산 명령은 테스트넷 자금을 쓸 수 있습니다. 테스트넷 파트너 서버는 출금 전환만 지원하며 전환을 되돌릴 수 없습니다.

`pnpm demo:ios`는 항상 로컬 Anvil에서 실행합니다. LLM 에이전트 서버의 기본값은 Maroo 테스트넷이고 `--network anvil`로 로컬 Anvil을 선택할 수 있습니다. Maroo에서 서명하려면 `MW3_WALLET_NETWORK=maroo`로 설정한 MW3 Wallet 빌드가 필요합니다. [iOS 테스트넷 안내](https://github.com/Kairose-master/mobile-web3/blob/main/examples/ios/README.ko.md#maroo-테스트넷에서-실행하기)를 참고하세요.
