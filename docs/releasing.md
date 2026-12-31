# Releasing to npm

> **Nothing has been published to npm yet.** This guide covers preparing and checking a release. Publishing is a manual step for a maintainer. The packages are unaudited prototypes for testnet use only.

## What gets published

Publish in this order, so that each package's internal dependencies are already on npm:

| Step | Package | Internal dependencies |
| :--- | :--- | :--- |
| 1 | `@mobile-web3/shared` | None |
| 2 | `@mobile-web3/protocol` | `shared` |
| 3 | `@mobile-web3/app2app` | `shared`, `protocol` |
| 4 | `@mobile-web3/policy-ifc` | `shared`, `protocol` |
| 5 | `@mobile-web3/web3-settlement` | `shared` |
| 6 | `@mobile-web3/a2a` | `shared`, `protocol` |
| 7 | `@mobile-web3/mcp-server` | `shared`, `protocol`, `app2app`, `policy-ifc` |
| 8 | `@mobile-web3/phone-control` | `shared` |
| 9 | `@mobile-web3/conformance` | `protocol` |

`@mobile-web3/demo` is private and must stay private.

**Use pnpm, not npm, to pack and publish.** pnpm does two things that npm does not:

- It replaces `workspace:*` with the exact version, such as `0.1.0`.
- It adds the root `LICENSE` to each tarball. The package directories have no copy of their own. This was checked with pnpm 10.34.11 and 11.7.0.

## Check a release without publishing

These steps need no npm login and upload nothing.

1. Start from a clean checkout of the commit to release. `dist/` is ignored by Git, and files left from an older build would be packed.
2. Build and test:

   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   pnpm typecheck
   pnpm test
   ```

3. Preview the contents, then create the tarballs:

   ```bash
   rm -rf /tmp/mw3-packs && mkdir -p /tmp/mw3-packs
   for name in shared protocol app2app policy-ifc web3-settlement a2a mcp-server phone-control conformance; do
     (cd "packages/$name" && pnpm pack --dry-run && pnpm pack --pack-destination /tmp/mw3-packs) || break
   done
   ```

4. Inspect each tarball:

   ```bash
   for file in /tmp/mw3-packs/*.tgz; do
     echo "$file"
     tar -tzf "$file"
     tar -xOzf "$file" package/package.json | grep -n "workspace:"   # must print nothing
   done
   ```

   Each one must contain only `dist/`, `README.md`, `LICENSE` and `package.json`, with no test, `.env` or key files. `conformance` contains two private keys on purpose: they are the publicly known Anvil test keys #0 and #1.

5. Install the tarballs in an empty project and import a package:

   ```bash
   mkdir /tmp/mw3-smoke && cd /tmp/mw3-smoke
   npm init -y
   npm install /tmp/mw3-packs/mobile-web3-shared-0.1.0.tgz /tmp/mw3-packs/mobile-web3-protocol-0.1.0.tgz
   node --input-type=module -e 'import { PROTOCOL_SCHEMAS } from "@mobile-web3/protocol"; console.log(Object.keys(PROTOCOL_SCHEMAS))'
   ```

   Install every internal dependency from its tarball too, because none of them is on npm yet.

## Publish (maintainers only)

You need an npm account that is logged in (`npm whoami`) and has publish access to the `@mobile-web3` scope. Confirm that access before starting. A published version cannot be replaced, so fix mistakes in a new version.

1. Finish the checks above, and commit everything. pnpm refuses to publish from a working tree with changes.
2. In each package directory, in the order above, run `pnpm publish`. `publishConfig.access` is already `public`.
3. Update the places that say nothing is published: this page, the [changelog](../CHANGELOG.md) and the [MCP setup guide](./mcp-setup.md).

## 한국어 요약

- **아직 npm에 배포한 패키지는 없습니다.** 패키지는 외부 감사를 받지 않은 테스트넷 전용 프로토타입입니다.
- 배포 순서는 `shared` → `protocol` → `app2app` → `policy-ifc` → `web3-settlement` → `a2a` → `mcp-server` → `phone-control` → `conformance`입니다. `demo`는 비공개로 유지합니다.
- npm이 아니라 pnpm으로 패킹하고 배포하세요. pnpm은 `workspace:*`를 실제 버전으로 바꾸고 루트의 `LICENSE`를 각 tarball에 넣습니다.
- 배포 전에 빌드, 타입 검사, 테스트를 마치고 tarball의 파일 목록과 설치 여부를 확인하세요.
- 실제로 배포하려면 `@mobile-web3` 스코프에 배포 권한이 있는 계정으로 npm에 로그인해야 합니다. 한 번 배포한 버전은 다시 덮어쓸 수 없습니다.
