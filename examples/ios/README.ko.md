**언어:** [English](./README.md) | 한국어

# iOS 소유자 승인 데모

AI 에이전트는 전환을 요청할 수만 있고 승인은 소유자의 지갑에서만 할 수 있음을 네이티브 SwiftUI 앱 두 개로 보여 줍니다. 첫 번째 요청은 거절합니다. 두 번째 요청은 지갑에서 승인하고 서명해 로컬 Anvil 체인에서 정산합니다. 같은 서명을 다시 쓰면 `NonceAlreadyUsed`로 거부됩니다.

> **`pnpm demo:ios`는 로컬 전용입니다.** iOS 시뮬레이터와 로컬 Anvil, 데모용 키로 실행하며 실제 자금은 오가지 않고, 네트워크를 바꾸는 옵션도 없습니다. "AI 에이전트"는 LLM이 아니라 정해진 동작을 실행하는 버튼입니다. Maroo 테스트넷에서 정산하려면 LLM 에이전트 버전을 사용하세요. [Maroo 테스트넷에서 실행하기](#maroo-테스트넷에서-실행하기)를 참고하세요.

## 실행하기

필요한 것:

- Apple Silicon Mac
- [Xcode](https://apps.apple.com/app/xcode/id497799835)(한 번 이상 실행한 상태)와 iOS 17 이상 시뮬레이터 런타임
- [Node.js](https://nodejs.org/) 22.13 이상, [pnpm](https://pnpm.io/installation) 10 이상
- [Foundry](https://getfoundry.sh/)(`anvil`, `forge`)

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install
pnpm demo:ios
```

이 명령은 먼저 필요한 도구를 확인하고, 빠진 것이 있으면 해결 방법을 알려 줍니다. 이어서 필요하면 의존성을 설치하고, 전체를 빌드하고, 시뮬레이터를 부팅하고, 로컬 체인과 서버를 시작한 뒤 UI 테스트로 전체 과정을 실행합니다. Apple 개발자 계정은 필요 없습니다.

성공하면 마지막에 정산 트랜잭션과 재사용 거부 결과가 나옵니다.

```text
==> Demo passed
Rejected:        first request; nothing was signed and no balance changed
Settled:         0x… (block 3, local Anvil)
Replay refused:  NonceAlreadyUsed (reverted transaction 0x…)
```

모든 단계가 통과해야만 종료 코드가 0입니다. 이 모드에서는 시뮬레이터 창을 열지 않습니다. 화면을 보려면 Device Hub나 Simulator를 직접 여세요.

### 직접 조작하기

```bash
pnpm demo:ios --manual
```

Device Hub(Xcode 27) 또는 Simulator(이전 Xcode)를 연 다음, **MW3 Wallet**을 먼저 실행해 주소를 등록하고 **MW3 Partner**를 실행합니다. 터미널에 나오는 순서대로 진행하고, 끝나면 Ctrl+C를 누르세요.

### 영상 녹화하기

```bash
pnpm demo:ios --record out.mp4
pnpm demo:ios --manual --record out.mp4
```

경로는 명령을 실행한 디렉터리를 기준으로 합니다. 이미 있는 파일은 덮어쓰지 않습니다. 자동 실행을 녹화하면 UI 테스트가 준비되는 시간도 앞부분에 들어가므로, 필요하면 잘라 내세요. 직접 조작할 때 Ctrl+C를 누르면 영상 저장을 마친 뒤 종료합니다. 실행에 실패해도 그때까지 녹화한 파일은 남지만, 완료된 데모 영상은 아닙니다.

### 옵션

| 옵션 또는 환경 변수 | 용도 |
| --- | --- |
| `--manual` | Ctrl+C를 누를 때까지 앱을 직접 조작 |
| `--record <file.mp4>` | 시뮬레이터 화면 녹화 |
| `--help` | 사용법 표시 |
| `MW3_UDID` | 특정 시뮬레이터 사용 |
| `MW3_SIM_NAME` | 이 이름의 시뮬레이터 재사용(기본값 `mobile-web3 Demo`) |
| `MW3_PAUSE` | 자동 실행 시 탭하기 전 대기 시간(초, 기본값 `2.5`) |

### 종료할 때 정리하는 것

성공하거나 실패하거나 Ctrl+C를 누르면 서버, Anvil, UI 테스트, 녹화를 종료하고 임시 빌드 디렉터리를 삭제합니다. 시뮬레이터는 이 명령이 부팅한 경우에만 종료하고, 이 명령이 만든 경우에만 삭제합니다. 이미 실행 중이던 시뮬레이터에서는 데모 앱만 닫고 설치된 상태로 둡니다. 의존성과 `dist/`, `contracts/out/` 빌드 결과는 저장소에 남으며 Git에서는 무시됩니다.

## Maroo 테스트넷에서 실행하기

`pnpm demo:ios`와 `server/run.ts`는 항상 Anvil을 시작합니다. Maroo에서는 [LLM 에이전트 데모](../llm-agent/README.md)를 사용합니다. 이 데모의 서버는 포트 8788에서 같은 `/demo` API를 제공하고, 채팅 앱이 MW3 Partner를 대신합니다.

> **지갑을 Maroo용으로 빌드하세요.** MW3 Wallet은 빌드할 때 정한 체인 하나에만 서명합니다. 기본값은 로컬 Anvil(체인 `31337`)입니다. `AppB/build.sh`를 실행할 때 `MW3_WALLET_NETWORK=maroo`를 지정하면 Maroo 테스트넷(체인 `4100101`)에만 서명하고 화면에도 Maroo 테스트넷으로 표시하는 지갑이 만들어집니다. 어느 빌드든 다른 체인의 요청은 거부하며, 요청으로 이 설정을 바꿀 수 없습니다. 소스는 수정하지 않아도 됩니다.

추가로 필요한 것:

- `qwen2.5:3b`를 받은 [Ollama](https://ollama.com) 또는 다른 OpenAI 호환 엔드포인트
- `MAROO_COORDINATOR_ADDRESS`와 `MAROO_COORDINATOR_PRIVATE_KEY`가 있는 `~/.mobile-web3/maroo-testnet.env`(권한 `600`). 이 계정은 풀의 코디네이터여야 하고 가스로 쓸 tOKRW가 있어야 합니다.
- 풀의 충분한 tOKRW 잔액. 기본 풀 [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF)에는 기록된 테스트넷 실행 후 98.9 tOKRW가 남아 있었습니다. 데모 실행 전에 잔액을 확인하세요.

서버는 셸이나 env 파일의 `MAROO_CONVERSION_POOL_ADDRESS`, `pnpm maroo:deploy`가 남긴 로컬 기록, 위의 기본 풀 순서로 풀을 선택합니다. 예전 설정이 남아 있으면 [교체되었거나 폐기된 풀](../../docs/deployments/maroo-testnet.md)이 선택될 수 있으므로 아래 명령에서는 주소를 직접 지정합니다.

포트 8788을 쓰는 다른 데모를 종료한 뒤 실행하세요.

```bash
ollama pull qwen2.5:3b
pnpm install && pnpm build
MAROO_CONVERSION_POOL_ADDRESS=0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF \
  pnpm demo:llm-agent --network maroo
```

서버가 `contract=0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`를 출력하는지 확인하세요.

두 번째 터미널에서 iOS 17 이상 시뮬레이터를 골라 두 앱을 설치합니다.

```bash
xcrun simctl list devices available
xcrun simctl boot <SIMULATOR_UDID>            # 이미 부팅했다면 생략
open -a Simulator
examples/llm-agent/ios/build.sh <SIMULATOR_UDID>
MW3_WALLET_NETWORK=maroo examples/ios/AppB/build.sh <SIMULATOR_UDID>
```

지갑 빌드가 끝나면 `signs only for Maroo testnet, chain 4100101`이 출력되고, 앱 상단에는 "DEMO KEY - Maroo testnet only"가 표시됩니다.

| `MW3_WALLET_NETWORK` | 지갑이 서명하는 유일한 체인 |
| --- | --- |
| 지정하지 않음 또는 `anvil` | 로컬 Anvil, 체인 `31337` |
| `maroo` | Maroo 테스트넷, 체인 `4100101` |

다른 값을 지정하면 빌드가 중단됩니다. 두 빌드는 앱 ID가 같아서 하나를 설치하면 다른 하나를 대체합니다. Anvil용으로 되돌리려면 변수 없이 `AppB/build.sh`를 다시 실행하세요. `pnpm demo:ios`와 `integration/build-all.sh`는 항상 Anvil용 지갑을 빌드합니다.

MW3 Wallet을 먼저 열어 주소를 등록한 다음 **MW3 AI Agent**를 여세요. 10포인트를 0.5 tOKRW로 바꾸는 것처럼 작은 금액을 요청하고 지갑에서 승인합니다. 승인할 때마다 실제 테스트넷 트랜잭션을 보내며, 풀의 `maxPerTx`와 가용 잔액이 적용됩니다.

| 명령 | 기본 네트워크 | 다른 네트워크 |
| --- | --- | --- |
| `pnpm demo:ios` | 로컬 Anvil | 없음 |
| `pnpm demo:llm-agent` | Maroo 테스트넷 | `--network anvil` 또는 `MW3_NETWORK=anvil` |

**이전 컨트랙트의 과거 기록입니다.** 메인테이너가 Maroo 테스트넷에서 iOS 앱 두 개 사이의 정산을 확인했습니다: [`0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d), 블록 22394. 40포인트를 2 tOKRW로 바꾼 이 정산은 [이전 컨트랙트](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732), 즉 구버전(서명 없는 settle 포함, 폐기)에서 실행했습니다. [배포 기록](../../docs/deployments/maroo-testnet.md#ios-app-to-app-settlement-old-contract)을 참고하세요.

**이전 기본 풀에서는 스크립트로만 실행했습니다.** 2026-12-31에 이 흐름을 그대로 따르는 스크립트 `pnpm maroo:e2e --points 20`으로 [이전 기본 풀](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF)에서 20포인트를 0.2 tOKRW로 정산했습니다: [`0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b), 블록 74632. 같은 승인을 다시 제출하자 거부되었습니다. 2027-01-01(KST)에 현재 풀 [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF)에서 별도의 iOS LLM 에이전트 데모를 실행했습니다. 정산은 [`0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e`](https://explorer-testnet.maroo.io/tx/0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e), 블록 125662이고, 같은 승인의 재사용은 [`0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958`](https://explorer-testnet.maroo.io/tx/0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958), 블록 125683에서 거부되었습니다. 원래의 iOS 앱 두 개 사이의 정산은 현재 풀에서 다시 실행하지 않았습니다. [실행 기록](../../docs/deployments/maroo-testnet.md#settlement-and-replay-2026-12-31-re-run)을 참고하세요.

## 문제 해결

- **첫 부팅이 느립니다.** 새 시뮬레이터는 첫 부팅에 몇 분이 걸릴 수 있고, 메모리가 8GB인 Mac에서는 더 오래 걸립니다. 명령은 진행 상황을 표시하며 최대 20분 동안 기다립니다. 실행할 때마다 첫 부팅을 반복하지 않으려면 데모가 재사용할 시뮬레이터를 만들어 두세요.

  ```bash
  xcrun simctl create "mobile-web3 Demo" "iPhone 17 Pro"
  ```

- **시뮬레이터가 느리거나 시간이 초과됩니다.** 다른 앱과 시뮬레이터를 닫고 다시 실행하세요. 두 번째 실행부터는 대체로 더 빠릅니다.
- **"Port 8788 is already in use"가 나옵니다.** 메시지에 포트를 사용하는 프로그램이 표시됩니다. 데모는 그 프로그램을 종료하지 않으므로 직접 닫고 다시 실행하세요. 두 앱에 이 포트가 고정되어 있어 Mac 한 대에서 데모를 하나만 실행할 수 있습니다. Anvil과 파트너 서버는 비어 있는 포트를 사용합니다.
- **"No iOS 17 or later simulator runtime is installed"가 나옵니다.** `xcodebuild -downloadPlatform iOS`를 실행하세요.
- **"Xcode is not ready"가 나옵니다.** Xcode를 한 번 실행한 뒤 `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`를 실행하세요.
- **직접 조작할 때 iPhone 화면이 보이지 않습니다.** Device Hub나 Simulator에서 터미널에 표시된 이름의 시뮬레이터를 선택하세요.
- **`kill -9`로 강제 종료했습니다.** 이 경우에는 정리 작업을 할 수 없습니다. `lsof -nP -iTCP:8788 -sTCP:LISTEN`과 `pgrep -fl anvil`로 남은 프로세스를 확인하세요.

## 동작 방식

```text
                 mw3-wallet://approve (quote)
  +-------------+ ---------------------------> +-------------+
  | MW3 Partner |                              | MW3 Wallet  |
  |   (App A)   | <--------------------------- |   (App B)   |
  +-------------+  mw3-partner://callback      +-------------+
         |         (signature or rejection)           |
         | HTTP: state, request,                      | HTTP: register
         | submit, reject, replay                     | (address only)
         v                                            v
  +----------------------------------------------------------+
  | Demo server, 127.0.0.1:8788                              |
  |   calls the reference partner server for quotes and      |
  |   conversions (HTTP, free local port)                    |
  +----------------------------------------------------------+
         | JSON-RPC: deploy, settle, replay, read balances
         v
  +----------------------------------------------------------+
  | Anvil (free local port): OkrwConversionPool contract     |
  +----------------------------------------------------------+
```

두 앱은 견적과 승인 결과를 URL 스킴으로만 주고받습니다. 두 앱 모두 데모 서버에도 직접 연결하지만, Anvil에는 연결하지 않습니다.

1. MW3 Wallet이 데모용 키를 만들고 주소를 서버에 등록합니다.
2. MW3 Partner가 20,000포인트를 1,000 OKRW로 바꾸는 견적을 요청하고, 그 견적으로 MW3 Wallet을 엽니다.
3. 지갑은 화면에 표시하는 견적이 서명할 데이터와 같은지 확인합니다.
4. 소유자가 **Reject**를 탭하면 아무것도 서명하지 않습니다. MW3 Partner가 요청을 취소하며 잔액은 바뀌지 않습니다.
5. 소유자가 **Approve and sign**을 탭하면 지갑이 EIP-712 서명을 만들어 MW3 Partner로 돌려보냅니다.
6. MW3 Partner가 승인을 제출하고, 서버가 `settleOutboundWithOwnerApproval`로 정산합니다.
7. **Try replay**를 탭하면 서버가 같은 승인을 컨트랙트에 다시 보내고, 컨트랙트가 이를 거부합니다.

URL 형식, 서버 API, 서명 라이브러리와 개별 테스트는 [영문 문서](./README.md#links-between-the-apps)를 참고하세요.

## 한계

- **시뮬레이터 전용입니다.** 빌드 스크립트는 실제 iPhone을 지원하지 않습니다.
- **키는 데모용으로만 관리합니다.** Face ID나 암호 없이 탭만으로 서명하며, 키를 앱 메모리에 올립니다. 실제 자산에 사용하지 마세요.
- **커스텀 URL 스킴으로는 어떤 앱이 요청했는지 증명할 수 없습니다.** 다른 앱이 같은 스킴을 등록할 수 있습니다.
- **한 방향만 지원합니다.** 포인트를 OKRW로 바꾸는 전환만 보여 줍니다.
- **상태는 임시로 저장됩니다.** 서버를 다시 시작하면 포인트와 Anvil 체인이 초기화됩니다. 재사용하는 시뮬레이터에는 지갑 키가 남습니다.
- **가상의 파트너를 사용하며 외부 감사를 받지 않았습니다.** 자세한 내용은 [프로젝트 README](../../README.ko.md)를 참고하세요.
