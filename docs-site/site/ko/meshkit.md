# MeshKit 어댑터

[MeshKit](https://github.com/Q00/meshkit)은 앱 간 MCP 요청과 영수증에 서명합니다. 예제의 `agent_caller.py`는 `partner_mesh_server.py`에 서명된 요청을 보내고, 어댑터는 HTTP로 파트너를 호출해 Ed25519 영수증을 검증합니다. 어댑터 서명은 응답의 출처를 확인해 줍니다. 정확한 전환을 승인하는 것은 별도의 소유자 EIP-712 서명뿐입니다.

## 로컬 실행

저장소 루트 의존성을 먼저 설치하세요. Python 데모에는 Node.js와 pnpm 외에 Git, `uv`가 필요합니다. 저장소 루트에서 실행합니다.

```bash
pnpm demo:meshkit
pnpm test:meshkit
```

설치 스크립트는 Python 3.13과 커밋을 고정한 MeshKit을 사용합니다. 데모는 검증된 견적을 반환하고, 승인 없는 요청은 거부하며, 승인 전환에는 `completed`와 `SETTLED`를 반환합니다. 동일한 MeshKit 요청은 `replay_detected`, 새 전송 봉투에 사용한 소유자 승인을 넣으면 `MW3_NONCE_REPLAY`로 거부됩니다. 서로 다른 계층의 재사용 방지입니다.

도구는 `mobileweb3.quote`, `mobileweb3.convert`, `mobileweb3.status`입니다. 결과가 `unknown`이면 상태를 조회하거나 새 MeshKit 봉투에 같은 전환 JSON과 파트너 멱등성 키를 담아 다시 요청하세요. 이전 요청이 실패했다고 단정하면 안 됩니다. 호출자 키는 시작 시 고정됩니다. 어댑터의 SQLite 재사용 방지 기록은 파트너의 인메모리 원장을 영구화하지 않습니다.

## iOS MeshKit 모드

Apple silicon Mac에 Xcode, iOS 17 이상 시뮬레이터 런타임과 Foundry를 준비하고 위의 Python 어댑터 요구 사항을 갖춘 뒤 루트에서 실행합니다.

```bash
pnpm demo:ios:meshkit
```

로컬 Anvil(체인 `31337`), 파트너와 어댑터를 시작하고 시뮬레이터에 앱 두 개를 설치합니다. 테스트는 거절, 재견적, MW3 Wallet 서명, 정산, 승인 재사용 거부를 확인합니다. MW3 Partner에는 **MeshKit · signed calls**가 표시됩니다. 소유자 키는 MW3 Wallet 안에 남습니다. 일반 `pnpm demo:ios`는 HTTP만 사용하며, `bash examples/meshkit/ios/run.sh`는 시뮬레이터 없이 별도의 macOS Swift 에이전트를 실행합니다.

## 테스트넷과의 차이

`pnpm demo:meshkit:maroo`는 읽기 전용이 아닙니다. 코디네이터 설정과 자금이 있는 풀이 필요하며 10 tOKRW를 지급합니다. 저장소의 MeshKit 실행 기록은 모두 폐기된 컨트랙트를 사용했고 현재 풀에서는 아직 실행하지 않았습니다. [Maroo 테스트넷](./maroo-testnet.md)을 참고하세요.

[Python 어댑터 가이드](https://github.com/Kairose-master/mobile-web3/blob/main/examples/meshkit/README.md) · [Swift 및 시뮬레이터 가이드](https://github.com/Kairose-master/mobile-web3/blob/main/examples/meshkit/ios/README.md)
