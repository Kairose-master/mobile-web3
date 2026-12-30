# 1. Balance options when leaving an app

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

A user leaving an app has a remaining balance. The user needs to choose one outcome: a refund, a transfer to a partner app, or a donation.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | The app the user is leaving, or the user's agent | Presents three alternative quotes |
| Approver | The account owner | Chooses and signs exactly one option |
| Settler | The issuing app's server, together with the receiving app where needed | Pays out or transfers the balance and closes the account |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Leaving app
    participant W as User wallet
    participant S as Issuing server
    participant P as Refund, transfer or donation recipient
    R->>S: Request options for the remaining balance
    S->>W: Show refund, transfer and donation quotes
    W->>S: Owner signs one selected quote
    S->>P: Settle the selected outcome; notify the recipient if needed
    S->>W: Close the account after settlement and issue a receipt
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

The app or agent handling the departure must not change where the balance goes. The receiving app can independently verify which transfer the user accepted.

## When a server alone is enough

The owner closes the account inside the same app, receives a refund to an already verified account, and no other company needs proof of consent.

## Support in v1

**Available in current v1:** An optional conversion of remaining points to OKRW, sent to the owner.

**Requires an extension (proposed):** KRW refunds, partner-to-partner point transfers, donation consent, and closing the account need new message types. The three proposed quotes are alternatives: the server must accept only one for a given closureId and reject any later choice. It closes the account only after settlement succeeds. If the outcome is unknown, it reconciles before retrying.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [v1.json](./v1.json): related operations using existing v1 quotes, approvals, mandates or revocations.
- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "account-closure-refund",
  "partnerId": "demo-reading-app",
  "messageType": "ProposedAccountClosure",
  "terms": {
    "closureId": "demo-closure-001",
    "disposition": "refund",
    "currency": "KRW",
    "amount": "1200",
    "destination": "demo-refund-account-reference",
    "recipient": "0x000000000000000000000000000000000000a001",
    "closeAccountAfterSettlement": true
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x3c9aeb11c93bd0df4c504518af303b2cc47a1565cdb75d6eab22f524306db9b0"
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
    "ProposedAccountClosure": [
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
        "name": "closureId",
        "type": "string"
      },
      {
        "name": "disposition",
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
        "name": "destination",
        "type": "string"
      },
      {
        "name": "recipient",
        "type": "address"
      },
      {
        "name": "closeAccountAfterSettlement",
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
  "primaryType": "ProposedAccountClosure",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d001",
    "salt": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8"
  },
  "message": {
    "quoteHash": "0x3c9aeb11c93bd0df4c504518af303b2cc47a1565cdb75d6eab22f524306db9b0",
    "partnerIdHash": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "owner",
    "closureId": "demo-closure-001",
    "disposition": "refund",
    "currency": "KRW",
    "amount": "1200",
    "destination": "demo-refund-account-reference",
    "recipient": "0x000000000000000000000000000000000000a001",
    "closeAccountAfterSettlement": true,
    "nonce": "1002",
    "deadline": 1800003600
  }
}
```

## First experiment

Build the departure-to-transfer flow with two fictional apps and compare completion rates with the existing departure screen for ten users.
