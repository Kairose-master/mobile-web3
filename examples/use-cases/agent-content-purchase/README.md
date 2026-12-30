# 3. Agent content purchase

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

A learning agent wants to buy one book chapter or one lesson. The owner needs to approve both the price and how the content may be used.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | Learning agent | Finds content and requests a purchase quote |
| Approver | The user who pays | Approves price, content and usage rights |
| Settler | Publisher or course platform server | Charges in KRW and grants access |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Learning agent
    participant W as Owner wallet
    participant S as Publisher server
    participant P as KRW payment provider
    R->>S: Request a quote for one chapter
    S->>W: Show price and usage rights
    W->>S: Owner signs price and rights
    S->>P: Charge the approved KRW amount
    S->>R: Grant access and return a receipt; AI input remains disallowed
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

The agent choosing the content is different from the person paying for it. The owner must decide whether the agent may read purchased text as model input; a general budget does not express that choice.

## When a server alone is enough

The user buys content directly from one platform, or makes many low-value purchases where asking for every approval would cause approval fatigue.

## Support in v1

**Available in current v1:** Only the general principles and transport patterns. There is no v1 content-license message, and the existing x402 demo is separate from owner approval.

**Requires an extension (proposed):** A purchase message must bind the content identifier, KRW price and license. In this sample the user may read the chapter for 30 days, but the agent may not send it to a model or redistribute it. The platform must enforce those rights. A signature records consent; it cannot technically prevent copying by a recipient that already has the content.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "agent-content-purchase-chapter",
  "partnerId": "demo-reading-app",
  "messageType": "ProposedContentPurchase",
  "terms": {
    "contentId": "demo-book-001/chapter-03",
    "currency": "KRW",
    "amount": "1500",
    "recipient": "0x000000000000000000000000000000000000c002",
    "agentId": "agent.demo",
    "usage": "read_only",
    "allowAiInput": false,
    "allowRedistribution": false,
    "accessExpiresAt": 1802592000
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x0901c473ab48aae7a08714e09c846b0428a565c0e1058cc808deaa2e2d298aa8"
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
    "ProposedContentPurchase": [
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
        "name": "contentId",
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
        "name": "agentId",
        "type": "string"
      },
      {
        "name": "usage",
        "type": "string"
      },
      {
        "name": "allowAiInput",
        "type": "bool"
      },
      {
        "name": "allowRedistribution",
        "type": "bool"
      },
      {
        "name": "accessExpiresAt",
        "type": "uint256"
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
  "primaryType": "ProposedContentPurchase",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d001",
    "salt": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8"
  },
  "message": {
    "quoteHash": "0x0901c473ab48aae7a08714e09c846b0428a565c0e1058cc808deaa2e2d298aa8",
    "partnerIdHash": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "owner",
    "contentId": "demo-book-001/chapter-03",
    "currency": "KRW",
    "amount": "1500",
    "recipient": "0x000000000000000000000000000000000000c002",
    "agentId": "agent.demo",
    "usage": "read_only",
    "allowAiInput": false,
    "allowRedistribution": false,
    "accessExpiresAt": 1802592000,
    "nonce": "1007",
    "deadline": 1800003600
  }
}
```

## First experiment

Connect x402 payments to owner approval for three test e-books and verify that payments without approval are refused.
