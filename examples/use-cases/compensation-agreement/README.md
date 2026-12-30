# 2. Compensation agreement

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

An AI support agent offers compensation for a delayed delivery or an outage. The customer and the company need the same record of what was agreed.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | AI support agent | Proposes a remedy for a support case |
| Approver | The customer and an authorized company representative | Both sign the same compensation terms |
| Settler | The company's compensation server | Checks both signatures and pays the compensation |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as AI support
    participant W as Customer wallet
    participant S as Compensation server
    participant P as Company signer
    R->>S: Draft compensation offer
    S->>W: Show the offer to the customer
    W->>S: Customer signs the offer
    P->>S: Authorized company signs the same terms
    S->>W: Pay compensation and issue a receipt
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

The support chatbot cannot itself authorize a payout. Both parties keep evidence of the agreed amount, which helps resolve later disputes about what was promised.

## When a server alone is enough

A single company issues a small standard refund that the customer accepts in its own app, and disputes rarely involve another party.

## Support in v1

**Available in current v1:** Only related building blocks: an owner signature for a conversion and a partner-signed receipt after a conversion state change. Neither expresses this agreement.

**Requires an extension (proposed):** Two parties must sign the same proposed quote. The server maps the company signer to a role through its own authenticated registry and checks that signer's compensation limit. The sample does not waive other claims. Changing either agreement term requires new signatures from both parties.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "compensation-agreement-agreement",
  "partnerId": "demo-shop-app",
  "messageType": "ProposedCompensationAgreement",
  "terms": {
    "caseId": "demo-support-001",
    "remedy": "krw_refund",
    "currency": "KRW",
    "amount": "5000",
    "recipient": "0x000000000000000000000000000000000000a001",
    "waivesOtherClaims": false
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x0cb93f8d073d3cbac8aea3a7d6849464075e4a092f895f7b7168cf7da53b96ee"
}
```

```json
{
  "types": {
    "EIP712Domain": [
      {
        "name": "name",
        "type": "string"
      },
      {
        "name": "version",
        "type": "string"
      },
      {
        "name": "chainId",
        "type": "uint256"
      },
      {
        "name": "verifyingContract",
        "type": "address"
      },
      {
        "name": "salt",
        "type": "bytes32"
      }
    ],
    "ProposedCompensationAgreement": [
      {
        "name": "quoteHash",
        "type": "bytes32"
      },
      {
        "name": "partnerIdHash",
        "type": "bytes32"
      },
      {
        "name": "signer",
        "type": "address"
      },
      {
        "name": "signerRole",
        "type": "string"
      },
      {
        "name": "caseId",
        "type": "string"
      },
      {
        "name": "remedy",
        "type": "string"
      },
      {
        "name": "currency",
        "type": "string"
      },
      {
        "name": "amount",
        "type": "uint256"
      },
      {
        "name": "recipient",
        "type": "address"
      },
      {
        "name": "waivesOtherClaims",
        "type": "bool"
      },
      {
        "name": "nonce",
        "type": "uint256"
      },
      {
        "name": "deadline",
        "type": "uint256"
      }
    ]
  },
  "primaryType": "ProposedCompensationAgreement",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d003",
    "salt": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff"
  },
  "message": {
    "quoteHash": "0x0cb93f8d073d3cbac8aea3a7d6849464075e4a092f895f7b7168cf7da53b96ee",
    "partnerIdHash": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "customer",
    "caseId": "demo-support-001",
    "remedy": "krw_refund",
    "currency": "KRW",
    "amount": "5000",
    "recipient": "0x000000000000000000000000000000000000a001",
    "waivesOtherClaims": false,
    "nonce": "1005",
    "deadline": 1800003600
  }
}
```

## First experiment

Create jointly signed records for 20 fictional incidents and measure how long it takes to reconstruct a dispute.
