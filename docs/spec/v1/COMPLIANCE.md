# Compliance Hooks for Integrators

> **This document is NOT legal advice and makes NO legal or regulatory compliance claims.**
>
> It lists technical features that an integrator can assess with qualified legal counsel. Using this protocol, or passing its conformance suite, does not make a service lawful, licensed, registered or exempt. 이 문서는 법률 자문이 아니며, 어떠한 법률·규제 준수도 보증하지 않습니다.

Legal information was checked on **30 December 2026** against the linked sources. Korean rules on stablecoins and AI agents are changing quickly, so check the current position before relying on anything here. This document is informative, and [SPEC.md](./SPEC.md) contains the normative rules.

## Contents

- [How to use this document](#how-to-use-this-document)
- [Prepaid instruments: 전자금융거래법](#prepaid-instruments-전자금융거래법)
- [KRW stablecoins: pending legislation](#krw-stablecoins-pending-legislation)
- [AI in finance: guidelines and security criteria](#ai-in-finance-guidelines-and-security-criteria)
- [Other areas to assess](#other-areas-to-assess)
- [Evidence the protocol can produce](#evidence-the-protocol-can-produce)
- [What the protocol does not provide](#what-the-protocol-does-not-provide)

## How to use this document

Each section gives a short factual background, questions for counsel, and technical hooks. A hook is something that the protocol, or an integrator's system around it, can record or enforce. **A hook does not show that a legal requirement is met.**

The first question is always who does what: who issues the points, who issues OKRW, who holds customer funds, who contracts with the user, and who operates the agent. The protocol's roles (Partner App, Owner, Agent, Coordinator) are technical and do not decide legal status.

## Prepaid instruments: 전자금융거래법

### Background

The Electronic Financial Transactions Act (전자금융거래법) defines a prepaid electronic payment instrument (선불전자지급수단) in terms of stored, transferable monetary value used to buy goods or services from third parties other than the issuer ([Korean Law Information Center](https://www.law.go.kr/LSW/lsInfoR.do?ancYnChk=0&chrClsCd=010202&efYd=20251216&lsiSeq=280277&urlMode=lsInfoP)).

- **Registration.** Exemptions exist for issuers with an outstanding balance below KRW 3 billion and annual issuance below KRW 50 billion, and for instruments used at only one merchant ([FSC, March 2025](https://fsc.go.kr/po010105/84178?curPage=1&srchBeginDt=&srchCtgry=5&srchEndDt=&srchKey=&srchText=)).
- **Protection of customer funds.** Article 25-2 requires registered issuers to keep prepaid funds under separate management (별도관리) through a trust, a deposit or payment guarantee insurance. A version in force from 17 December 2026 also restricts use of those funds for other purposes ([Article 25-2](https://www.law.go.kr/lsLinkCommonInfo.do?lsJoLnkSeq=1032978689)).
- **Amount protected.** The Enforcement Decree sets the amount at 100% or more, and includes value granted through discounts or bonus points ([FSC, September 2024](https://www.fsc.go.kr/edu/news/83084?srchCtgry=&curPage=33&srchKey=&srchText=,)).

### Questions for counsel

- Are the app's points a prepaid electronic payment instrument? Does the answer change if they can be converted to OKRW or used outside the app?
- Does convertibility affect an exemption that the issuer relies on now?
- Must bonus points (`bonusAmountOut`) be included in the protected amount?
- Does converting points count as a refund, a transfer, a payment or an exchange? Who is responsible for each?
- May protected prepaid funds be used to fund an OKRW pool at all?
- Which terms, notices, refund rights and error-handling duties apply?

### Technical hooks

| Topic | Hook | Integrator must add |
| :--- | :--- | :--- |
| Issuer registration | Stable `partnerId` and manifest | Registration status and evidence, checked before onboarding |
| Outstanding balance and issuance | Signed receipts with amounts and direction | Ledger reports and threshold alerts |
| Separate management | Holds and escrow separate conversion value from available value | The actual trust, deposit or insurance, with daily reconciliation. **On-chain escrow is not a substitute** |
| Refunds | `RELEASED`, `REFUNDED` and `REVERSED` states | Refund policy, fees, timing and customer support |
| Bonus value | Separate `bonusAmountOut` | Accounting treatment and disclosure |
| Disputes and errors | Approval, receipt and audit log for each `conversionId` | Complaint process and statutory response times |

## KRW stablecoins: pending legislation

### Background

As of 30 December 2026, South Korea has no law in force that specifically provides for issuing a KRW stablecoin (원화 스테이블코인).

- The FSC published a government proposal on 24 November 2026, and a bill titled 디지털자산업의 혁신과 이용자 보호에 관한 법률안 was introduced two days later. It has not passed, and its provisions would apply one year after promulgation ([BizWatch, December 2026](https://news.bizwatch.co.kr/article/finance/2026/12/22/0026)).
- The proposal would first allow issuance by consortia in which banks hold a majority ([Yonhap, December 2026](https://www.yna.co.kr/view/AKR20261214062800002)). Reports also describe a reserve requirement of at least 100% ([Nate News, December 2026](https://news.nate.com/view/20261230n08034)).
- A separate bill on the use of stablecoins for payments is reported to be planned for early 2027 ([Edaily, December 2026](https://www.edaily.co.kr/News/Read?newsId=03198006645681144)).

These are proposals and may change or fail.

**OKRW in this repository is a test asset on local chains.** The project does not issue it, hold reserves for it, or claim that it can be redeemed for won.

### Questions for counsel

- What is the legal nature of the OKRW asset that you plan to use, and who is its issuer?
- Can the service operate at all before a law takes effect, for example within a regulatory sandbox?
- Does operating a pool, escrow or coordinator amount to exchange, custody, transfer or brokerage of virtual assets? Consider the Virtual Asset User Protection Act (가상자산이용자보호법) and the Specified Financial Information Act (특정금융정보법).
- Does on-chain settlement create cross-border or foreign exchange issues?
- Who must redeem OKRW, at what value and how quickly?

### Technical hooks

| Topic | Hook | Integrator must add |
| :--- | :--- | :--- |
| Issuer change | `chainId` and `verifyingContract` select the settlement asset and pool | Migration plan if only a licensed issuer's asset may be used |
| Reserves | None | Reserve holding, attestation and publication by the issuer |
| Pool liquidity | On-chain balance and escrow total are readable | Reconciliation with reserves and liabilities |
| Redemption | Conversion states and receipts | Won redemption, which is outside the protocol |
| Pause | Contract `setPaused`, partner stop switch | Authority, procedure and customer notice |
| Screening | `REJECTED` state before value moves | Identity, sanctions and transfer information checks |

`setPaused` in the current contract does not block issuer withdrawals, release or refund of existing escrows, or `revokeNonce`. Assess whether that is appropriate.

## AI in finance: guidelines and security criteria

### Background

**금융위원회 AI 가이드라인.** The FSC's revised Guideline on AI in the Financial Sector (금융분야 인공지능 가이드라인) took effect on 22 June 2026. It is self-regulation with seven principles: governance, legality, AI as an assistive means (보조수단성), reliability, financial stability, good faith and security ([FSC](https://www.fsc.go.kr/no010101/87142)).

**금융보안원 AI 에이전트 보안 평가기준.** In October 2026 the Financial Security Institute announced security evaluation criteria for AI agents, with 17 items. They include tool permission control, human approval, avoiding overload of human reviewers, a kill switch, communication between agents, and logging. A pilot was planned until the end of 2026, with formal use from 2027 ([FSI](https://www.fsec.or.kr/bbs/detail?menuNo=69&bbsNo=12122)).

**AI agent pilots.** On 30 December 2026 the FSC announced staged pilots from the first quarter of 2027. It plans a standard protocol that checks the agent's identity, the scope of its authority and the user's final approval before a transaction runs. A separate Korean agent payment protocol, K-Agent, is also being developed ([FSC](https://www.fsc.go.kr/no010101/88495)).

This protocol is not K-Agent, has not been assessed under any of these frameworks, and has no endorsement from these bodies.

### Questions for counsel

- Do these guidelines apply to you directly, through a financial partner, or not at all?
- Is one signature for each conversion adequate evidence of user confirmation in your service?
- Who is responsible when an agent misleads an owner who then signs?
- Would you need to use, or interoperate with, a national agent payment standard?
- Which duties arise under the AI Basic Act (인공지능 발전과 신뢰 기반 조성 등에 관한 기본법)?

### Technical hooks

| Topic | Hook | SPEC.md | Integrator must add |
| :--- | :--- | :--- | :--- |
| Human approval | A signed `OwnerApproval` for every conversion. A mandate does not replace it | 5.2, 7.1 | Proof that the terms were shown and understood |
| Reviewer overload | Mandate limits, rate limits | 7.2, 12 | Limits on prompts, warnings for unusual requests |
| Spending caps | Per-conversion and sliding-window limits | 7.2 | Default caps for each user and risk level |
| Kill switch | Revocation, cancellation, contract pause | 7.3, 7.4 | One control that stops all agents, with a tested procedure |
| Tool permissions | Quoting and approval are separate. The server holds no owner key | 10.2 | Sandbox and allowlist for the agent's other tools |
| Agent identity | `agentId` is bound into the approval | 8 | Authentication of the agent. `agentId` alone proves nothing |
| Agent communication | Structured, signed requests over A2A | 10.3 | Mutual authentication |
| Audit trail | Signed receipts and hash-chained log | 13 | Records of the model's inputs, reasoning and tool calls. **The protocol does not record these** |
| Failure containment | Defined failure states and reconciliation | 9.3, 9.4 | Monitoring and incident reporting |

## Other areas to assess

This list is a starting point and is not complete.

| Area | Examples to raise with counsel |
| :--- | :--- |
| Personal data | Korea's Personal Information Protection Act (개인정보 보호법), EU GDPR. Public chains, erasure requests, overseas transfer, and data sent to model providers |
| Anti-money laundering | Customer checks, transaction monitoring, reporting, and the FATF "travel rule" for virtual asset transfers |
| Stablecoin rules abroad | EU MiCA and the US GENIUS Act, among others |
| Payments and e-money | Licensing in each country where users are located |
| Consumer protection | Unfair terms, disclosure of rates and fees, minors, withdrawal rights |
| Games and loyalty programs | Limits on converting game items or points to money. Korea's Game Industry Promotion Act (게임산업진흥에 관한 법률) needs specific review |
| Tax and accounting | Point liabilities, VAT, gains and reporting |
| Electronic signatures | Legal effect of a wallet signature as consent |

The protocol has no field for a user's country. An integrator that needs geographic restrictions must apply them before issuing a quote.

## Evidence the protocol can produce

| Question from an auditor | Evidence |
| :--- | :--- |
| What exactly did the owner agree to? | `OwnerApproval` and the quote behind `quoteHash` |
| Which agent asked for it? | `agentId`, plus the integrator's authentication log |
| Was it within the limits? | Mandate and recorded window spending |
| Could the owner stop it? | Revocations and the time they were accepted |
| What happened? | All receipt versions, the settlement transaction and the audit log |
| Has the record been changed? | Hash chain compared with an external checkpoint |

Retention periods are configurable because they depend on law and contract. See [SPEC.md section 13.3](./SPEC.md#133-evidence-and-retention) and the [privacy considerations](./SECURITY.md#privacy).

## What the protocol does not provide

- A license, registration, exemption or approval in any country.
- Safeguarding of customer funds, reserves or a redemption guarantee.
- Identity checks, sanctions screening, or suspicious transaction reports.
- Legal terms, disclosures or a dispute process.
- An assessment of the AI model, or a record of how it reached a decision.
- An external security audit.

**Before a public launch, get written advice from qualified counsel in each country where you operate or have users. Where appropriate, consult the regulator.**
