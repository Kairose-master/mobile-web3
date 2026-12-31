# MCP 서버

`mobile-web3-mcp`는 로컬 시뮬레이션용 stdio 서버입니다. 초기 잔액을 가진 데모 사용자 `user-demo`의 잔액 조회, 양방향 견적, 전환 요청을 처리합니다. 서버에는 **소유자의 EVM 주소**만 알려 주세요. 서명 키는 전달하지 않습니다.

## 빌드 및 호스트 설정

[튜토리얼](./tutorial.md)에 따라 저장소를 설치하고 빌드합니다. 저장소 루트에서 실행 함수 두 개를 정의합니다.

```bash
MW3="$PWD"
mobile-web3-mcp() { node "$MW3/packages/mcp-server/dist/cli.js" "$@"; }
mobile-web3-owner-signer() { node "$MW3/packages/mcp-server/dist/owner-signer-cli.js" "$@"; }
```

아래 설정에서 복제한 저장소의 절대 경로와 실제 공개 주소 `OWNER_ADDRESS`를 사용하세요.

```json
{
  "mcpServers": {
    "mobile-web3": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js"],
      "env": { "MOBILE_WEB3_OWNER_ADDRESS": "OWNER_ADDRESS" }
    }
  }
}
```

Claude Desktop은 **Settings → Developer → Edit Config**에서 연 파일을 수정하고 다시 시작합니다. Cursor는 `.cursor/mcp.json`을 사용합니다(저장소 예제에서는 `"type": "stdio"`를 지정). Claude Code는 `.mcp.json` 또는 문서에 나온 `claude mcp add` 명령을 사용합니다. 호스트별 설정은 [원본 가이드](https://github.com/Kairose-master/mobile-web3/blob/main/docs/mcp-setup.md#host-configuration)에 있습니다.

CLI 옵션은 `--owner-address`이며, `--owner-address-file`로는 주소만 든 파일을 지정할 수 있습니다. 둘 다 없으면 견적만 제공하고 전환은 거부합니다. 견적의 기본 유효 기간은 300초(`--quote-ttl-sec` 또는 `MOBILE_WEB3_QUOTE_TTL_SEC`)입니다. 로그는 stderr로 나가고 stdout에는 MCP 메시지만 출력합니다.

## 견적, 검토, 승인 전달

1. `user-demo`와 `agent.demo`로 `app.starlight.quest`의 1,000 GOLD 출금 견적을 요청합니다. `quote`와 `approvalRequest`가 포함된 전체 JSON을 받아 서명기 쪽에 `quote.json`으로 저장하세요.
2. 에이전트에 셸 또는 파일 접근 권한이 있다면 별도 계정이나 다른 기기에 [소유자 서명기](https://github.com/Kairose-master/mobile-web3/blob/main/docs/mcp-setup.md#step-1-generate-the-owner-key)를 설정합니다. 그곳에서 보호된 데모 키 파일을 사용해 `mobile-web3-owner-signer sign --key ~/mw3-local-owner.key --quote quote.json`을 실행하세요. 요약은 stderr로, 승인은 stdout으로 출력되며 별도의 확인 질문은 없습니다. 조건이 맞지 않으면 승인 결과를 버리세요.
3. 서명된 객체만 `approval`로 `request_outbound_conversion` 또는 `request_inbound_conversion`에 전달합니다. `appId`, `quoteId`, `callerAgentId`와 수취인 또는 지급인을 그대로 사용하고 `idempotencyKey`를 전달하세요.

`REQUIRE_OWNER_APPROVAL`은 승인이 없음을, `DENY_APPROVAL_UNTRUSTED_ISSUER`는 설정된 소유자의 서명이 아님을 뜻합니다. `QUOTE_EXPIRED` 또는 `DENY_APPROVAL_REPLAYED`가 발생하면 새 견적을 받아 다시 검토하고 서명하세요. 승인이 있어도 지출 한도를 넘을 수 없습니다.

::: warning 로컬 상태와 키 분리
서버를 재시작하면 잔액, 견적, 사용한 승인과 지출 기록이 초기화됩니다. 파일 권한 `0600`으로는 소유자 계정에서 실행되는 에이전트를 막을 수 없습니다. 비공개 키는 MCP 설정, 채팅, 저장소 어디에도 넣지 마세요.
:::

[전체 설정과 문제 해결](https://github.com/Kairose-master/mobile-web3/blob/main/docs/mcp-setup.md) · [보안 모델](./security.md)
