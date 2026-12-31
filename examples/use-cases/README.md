# Use-case examples

[한국어](./README.ko.md)

> These eight scenarios are illustrative ideas, not actual partnerships or services. This document is not legal or regulatory advice.

## Overview

These examples show how several apps and AI agents could use a common mobile approval and receipt format. An app or agent makes a request. The owner reviews the exact terms and signs in a separate wallet. Another party can then verify that approval. The recommended default settlement is through existing servers and Korean won, with a blockchain only where it is needed.

**The current [v1 specification](../../docs/spec/v1/SPEC.md) covers conversions between app points and OKRW.** None of these eight scenarios is fully implemented by v1. Each folder separates any related v1 operations from the proposed extension. Adding this directory does not change the specification or the implementation.

| # | Use case | Available in current v1 | Extension needed (proposed) |
| :--- | :--- | :--- | :--- |
| 1 | [Balance options when leaving an app](./account-closure/README.md) | Optional conversion of remaining points to OKRW | KRW refund, partner transfer, donation, account closure |
| 2 | [Compensation agreement](./compensation-agreement/README.md) | None for the agreement itself | Company and customer sign the same agreement |
| 3 | [Agent content purchase](./agent-content-purchase/README.md) | None for content licenses | KRW purchase, license terms, owner-approved payment |
| 4 | [Conditional group order](./group-order/README.md) | Independent conversion by each participant | Minimum number of participants, conditional confirmation |
| 5 | [Passing on a cancelled seat](./cancelled-seat-transfer/README.md) | Independent conversion from buyer to seller | Joint approval and one-time reservation transfer |
| 6 | [Splitting a shared bill](./split-bill/README.md) | Independent conversion for each share | KRW repayment bound to receipt items |
| 7 | [On-site participation reward](./event-participation-reward/README.md) | None for data consent or reward issuance | Combined data consent and reward |
| 8 | [Handing over to a new AI assistant](./agent-handover/README.md) | Separate Level 2 revocations and mandates per partner | One approval across apps and coordinated handover |

## Reading the samples

- `v1.json` contains related examples using the existing [v1 JSON Schemas](../../docs/spec/v1/schemas/). It is omitted where v1 has no meaningful equivalent. A v1 conversion uses fictitious points at one DEMO point per OKRW; this rate is only an illustration.
- `proposed.json` contains the scenario's proposed quotes and approval data. These files follow [proposed.schema.json](./proposed.schema.json), a non-normative schema used only by these examples. Their EIP-712 domain name is `MobileWeb3App2AppProposed`, which separates them from v1 approvals.
- A proposed `quoteHash` is `keccak256` of the UTF-8 bytes of the quote without `quoteHash`, serialized as RFC 8785 canonical JSON. The same rule applies to v1 quotes. The wallet must recompute the hash and display the terms from the data being signed. For the assistant handover, it must also display the partner list committed to by `partnersHash`.
- All samples are unsigned. To create a v1 approval, sign `typedData` and put `domain`, `message` and the resulting signature into the existing envelope with `protocolVersion` set to `1.0` and `scheme` set to `eip712`. The `conversionRequest` field likewise omits `approval`. Mandate and revocation envelopes have `protocolVersion`, `domain`, `message` and `signature`, without `scheme`.
- Addresses are synthetic placeholders, and no private keys are included. All samples use local test chain ID 31337. The proposed server-only settlements retain domain fields to separate signatures. KRW amounts are whole won, DEMO points in proposed samples are whole points, and v1 OKRW amounts use 18 decimals.
- Timestamps are fixed Unix seconds starting at 1800000000 (2027-01-15 UTC). Use fresh quotes and deadlines outside these tests. A verifier must check the domain against its own configuration and identify authorized signers independently; a `signerRole` value is not proof of authority.

## Tests

```bash
pnpm install --frozen-lockfile
pnpm --filter @mobile-web3/shared build
pnpm --filter @mobile-web3/protocol exec vitest run src/__tests__/use-cases.test.ts
```

The [tests](../../packages/protocol/src/__tests__/use-cases.test.ts) run as part of `pnpm test`. They check the public v1 schemas, the proposed schema, hashes and consistency between messages. They also sign and verify copies with temporary keys generated in memory, and check that altered or expired approvals are rejected. They do not execute any of the proposed scenarios.

## Recommended direction

### 1. A common mobile approval and receipt specification

Position mobile-web3 as a mobile approval and receipt specification shared by multiple apps and AI agents, rather than as a points conversion app. Make existing servers and Korean won the default for settlement, and keep blockchain settlement optional. Treat it as a module for app points and access rights that works alongside AP2 and other agent payment standards.

### 2. A first four-to-six-week pilot

Connect a real LLM and run a four-to-six-week pilot with two small apps. The LLM finds reward points that are about to expire and suggests how to use them in the partner app. The user approves in the wallet, and the two servers apply the signed terms and exchange receipts. Use off-chain pilot points first.

Prerequisites:

- Fund the current [Maroo testnet pool](../../docs/deployments/maroo-testnet.md), or deploy your own. The current pool has no unsigned `settle` function.
- Move MCP to the v1 EIP-712 approval format.
- Add biometric authentication to the wallet.

Caller authentication, persistent storage and a legal review of cross-app point use are also needed before a live pilot. Transferring or using points at a partner app is itself beyond current v1 and needs an extension.

### 3. Use on-chain settlement selectively

Extend on-chain settlement only to cases that need it, such as depositing refund funds before a service shuts down or settling between companies in markets like Japan. The current contract allows only the coordinator to submit payments and allows the issuer to withdraw available pool funds, so it would need changes before users could claim refunds after the issuer's server shuts down.

## Limitations

- For transactions within one company, and for small or frequently canceled transactions, the difference from an ordinary server flow is small. Repeated signing adds friction.
- As of 2026-12-30, Korean legislation for won-denominated stablecoins has not taken effect.
- A signature shows that someone approved specific data. It does not prevent a user from approving misleading terms, and it does not by itself enforce payment by a server.
- Multi-party signatures, conditional confirmation and coordinated revocation are proposals here. Implementing them requires new wallet, server and verification behavior.
- The specification and SDK are useful only if apps integrate them. Commercial agreements and settlement funding between issuers remain necessary.

## Sources

The original sources below were checked on 2026-12-30. Citing an organization does not imply a partnership with this project.

| Source | Relevance |
| :--- | :--- |
| [Financial Services Commission, plan for AI agent trials in finance (2026-12-30)](https://www.fsc.go.kr/no010101/88495) | Separates an AI agent's decisions from execution and requires the user's final approval. |
| [Financial Services Commission, interpretation on free points (2025-03-21)](https://better.fsc.go.kr/fsc_new/replyCase/LawreqDetail.do?muNo=79&stNo=11&lawreqIdx=4902&actCd=R) | Addresses free points used to buy goods or services from a third party. |
| [Fair Trade Commission, survey of point practices (December 2024)](https://www.ftc.go.kr/www/downloadBbsFile.do?atchmnflNo=48053) | Reports on expiring retail points and insufficient advance notice. |
| [Fair Trade Commission, revised standard terms for games (2024)](https://www.ftc.go.kr/www/downloadBbsFile.do?atchmnflNo=46684) | Includes a dedicated refund channel for at least 30 days after a service ends. |
| [Korea Policy Briefing, gift certificate refunds](https://www.korea.kr/news/policyNewsView.do?newsId=148949397) | Background on refunds for expired mobile gift certificates. |
| [Kakao Pay, agentic payment trial](https://www.kakaopay.com/news/pr_detail?id=816) | Trial in which agents pay within permissions and limits set by the user, based on protocols such as x402. |
| [KDDI, exchange of Ponta points](https://newsroom.kddi.com/news/detail/kddi_nr-1182_4741.html) | Monthly exchange of up to 300 Ponta points into crypto assets or stablecoins in Japan. |
| [HashPort, NORM points reward exchange](https://wallet.hashport.com/news/moact) | Exchange of NORM participation reward points for JPYC. |
| [AP2 specification](https://ap2-protocol.org/ap2/specification/) | Defines signed mandates and receipts that can be used as evidence in disputes. |
| [Financial Services Commission, digital asset industry bill (2026-11-24)](https://www.fsc.go.kr/no010101/88199) | Announces the government's digital asset industry bill. |
| [Bizwatch, report on Korean won stablecoins (secondary source)](https://news.bizwatch.co.kr/article/finance/2026/12/22/0026) | Reports that the bill had not passed and that enforcement would follow one year after passage. |
