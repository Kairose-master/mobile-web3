# 30분 만에 내 앱에 연동하기

새로 복제한 저장소에서 시작해 메모리 안에서 양방향 전환을 실행합니다. Git, Node.js **22.13 이상**, npm/npx가 필요합니다. 시스템에 더 최신 버전이 있더라도 저장소 CI와 같은 pnpm **10**을 사용합니다. macOS 또는 Linux의 같은 터미널에서 순서대로 실행하세요. Foundry, 테스트넷, 별도로 설정한 키는 필요 없습니다.

## 1. 복제, 설치, 빌드 · 5분

`mobile-web3` 디렉터리가 아직 없는 곳에서 시작하세요. 이 튜토리얼은 아래 커밋을 기준으로 합니다.

```bash
node --version
npx --yes pnpm@10 --version
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
git checkout --detach c5d25942294464d09c961c654df33ae2b5e9fdcc
npx --yes pnpm@10 install --frozen-lockfile
npx --yes pnpm@10 build
```

Node 버전은 `v22.13.0` 이상, pnpm은 `10.x`로 표시됩니다. `c5d2594`에서 detached HEAD로 전환되며 TypeScript 빌드(`tsc -p tsconfig.json`)가 성공해야 합니다. 이후에도 저장소 루트에서 실행하세요.

## 2. 시뮬레이션 실행 · 5분

```bash
npx --yes pnpm@10 demo
```

```text
16/16 checks passed.
SUMMARY {"allPassed":true,"passed":16,"total":16,"mode":"maroo-local-simulation"}
```

요약 전에 승인된 출금·입금이 성공하고, 서명 없는 요청이나 변경 또는 재사용된 승인으로는 가치가 이동하지 않는 것을 확인할 수 있습니다. 보너스 포인트는 앱 안에서만 사용할 수 있습니다.

## 3. 가상 파트너 구현 및 실행 · 15분

[동작하는 예제](https://github.com/Kairose-master/mobile-web3/tree/c5d25942294464d09c961c654df33ae2b5e9fdcc/examples/custom-partner-app)를 `PartnerValueApp`의 시작점으로 사용하세요. 예제를 복사해 앱 식별자와 보너스 비율을 바꿉니다. 코디네이터는 실제 운영 앱을 등록할 수 없으므로 `fictional: true`를 유지하세요. 빌드된 패키지를 참조하는 상대 경로가 맞도록 원본과 같은 두 단계 깊이에 복사합니다. Bash 또는 Zsh에서 실행하세요.

```bash
mkdir -p local/partner-app
cp examples/custom-partner-app/{partner-app,conformance,run}.ts local/partner-app/
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const dir = 'local/partner-app';
const update = (file, replacements) => {
  const path = `${dir}/${file}`;
  let text = readFileSync(path, 'utf8');
  for (const [before, after] of replacements) {
    if (!text.includes(before)) throw new Error(`Template changed: ${file}: ${before}`);
    text = text.replaceAll(before, after);
  }
  writeFileSync(path, text);
};
update('partner-app.ts', [
  ['BeanBrewPointsApp', 'MyCafePointsApp'],
  ['BeanBrew', 'MyCafe'],
  ['app.beanbrew.points', 'app.mycafe.points'],
  ['inboundBonusBps: 500', 'inboundBonusBps: 1000'],
  ['+5% in-app bonus', '+10% in-app bonus'],
]);
update('run.ts', [
  ['BeanBrewPointsApp', 'MyCafePointsApp'],
  ['+ 50 bonus', '+ 100 bonus'],
  ['[4_000n, 50n, 0n]', '[4_000n, 100n, 0n]'],
]);
JS
npx --yes pnpm@10 exec tsx local/partner-app/run.ts
```

복사와 수정은 성공 시 출력이 없습니다. 실행기는 `PASS` 줄 9개와 다음 잔액을 출력합니다(일부 발췌).

```text
Conformance: app.mycafe.points
  PASS manifest, terms and quote lookups are usable by the coordinator
…
Outbound: points -> OKRW
  before: 5000 BEAN + 0 bonus | wallet 0 OKRW
  agent request without approval: refused
  approval signed by the agent itself: refused
  owner-approved request: converted, signed receipt verified
  after: 3000 BEAN + 0 bonus | wallet 200 OKRW

Inbound: OKRW -> points
  before: 3000 BEAN + 0 bonus | wallet 200 OKRW
  owner-approved request: converted, signed receipt verified
  after: 4000 BEAN + 100 bonus | wallet 100 OKRW

Done.
```

### 연동한 코드 읽기

1. **`partner-app.ts`에 원장 구현.** `getBalance`는 `available`, `bonus`, `held`를 반환합니다. `getQuote`와 `getInboundQuote`는 잔액을 바꾸지 않고 견적을 산정해 저장합니다. `getQuoteById`와 `getInboundQuoteById`는 타입에서는 선택 항목이지만 코디네이터에 필요합니다. `terms`에 환율과 한도를 정하고, OKRW 한 단위는 `ONE_OKRW_WEI`로 계산하세요. 왕복 전환으로 이익이 나는 기본 환율은 등록 시 거부됩니다.
2. **`run.ts`에서 등록.** `PolicyEngine`, `ReceiptIssuer`, `LocalOkrwSimulatorSettler`를 `ConversionCoordinator`에 연결한 다음 `registerApp(app)`을 호출합니다. 이 실습에서는 빌드된 패키지를 상대 경로로 읽습니다. 해당 패키지에 의존하는 앱에서는 `@mobile-web3/*`로 가져올 수 있지만, 이 SDK는 npm에 배포되어 있지 않습니다.
3. **견적 → 서명 → 출금.** `getQuote`, `buildConsentPayload`를 호출합니다. 시뮬레이션의 소유자는 `issueOneTimeApproval`로 정확한 견적에 서명합니다. 같은 앱, 견적, 에이전트, 수취인에 대한 `approvalToken`과 멱등성 키를 `convert`에 제출합니다. `hold`는 `available`만 보류하고, `commit`은 정산 후 차감을 확정하며, `release`는 실패가 확인된 보류를 돌려줍니다. 실행기는 서명된 영수증도 검증합니다.
4. **반대 방향으로 입금.** `getInboundQuote`, `buildInboundConsentPayload`, `convertInbound`를 호출합니다. 원래 지갑은 `payer`이고 승인 수취인은 견적의 `appPoolAddress`입니다. 결제 후 `credit`은 기본 포인트를 `available`에, 프로모션은 `bonus`에 적립합니다. 적립 결과가 불명확하면 `getCreditStatus`로 확인합니다.
5. **적합성 검사 유지.** `checkPartnerValueApp`은 새 앱 인스턴스를 만들어 견적 만료, 잔액 부족, 재시도와 동시 요청, 한 번만 차감·적립되는지, 보너스 분리를 검사합니다. 멱등성 키와 입력이 모두 같으면 기존 결과를 반환하고, 같은 키에 입력을 바꾸면 오류가 나야 합니다. 검사 중 잔액이 바뀌므로 테스트 인스턴스만 사용하세요.

::: warning 데모에서만 허용하는 단순화
이 실습은 같은 프로세스에서 소유자 서명을 만듭니다. 실제 연동에서는 소유자 기기 또는 별도의 신뢰 경계에 서명기를 두세요. 예제는 전달받은 결제 해시를 신뢰하지만, 실제 발행자는 결제를 검증하고 잔액, 견적, 멱등성 기록을 원자적으로 영구 저장해야 합니다.
:::

## 4. 로컬 프로토콜 테스트 · 5분

이 단계는 앞에서 바꾼 앱 클래스가 아니라 기본 참조 HTTP 서버를 검사합니다. 테스트넷을 사용하지 않으며 출력에 표시되는 포트는 매번 달라질 수 있습니다.

```bash
npx --yes pnpm@10 conformance -- --self-test
```

```text
26 passed, 0 failed, 0 skipped
```

**선택:** [MCP 호스트 연결하기](./mcp.md). 기본 MCP 서버는 기본 시뮬레이션 앱을 제공하며 `MyCafePointsApp`을 자동으로 불러오지 않습니다. 서버 밖에서 소유자가 서명하는 방법은 MCP 가이드에 있습니다. 직접 연동할 때는 [API 레퍼런스 (영어)](/api/)를 참고하세요.
