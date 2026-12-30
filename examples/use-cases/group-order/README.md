# 4. Conditional group order

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

An alumni group or club orders merchandise. The order should go ahead only if enough people join by the deadline.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | Group organizer | Creates the order and recruits participants |
| Approver | Each participant | Approves only their own item, price and the common condition |
| Settler | Merchant server and KRW payment provider | Confirms all orders or cancels them all |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Organizer
    participant W as Participant wallets
    participant S as Merchant server
    participant P as KRW payment provider
    R->>S: Create an order with a minimum of three participants
    S->>W: Show each participant their own item and price
    W->>S: Each participant signs their own terms
    S->>P: If at least three distinct participants signed by the deadline, charge all
    S->>W: Otherwise cancel without charging; return receipts
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

The organizer should not collect money into a personal account or change a participant's price. Each participant commits only to the item and price they signed.

## When a server alone is enough

The organizer only collects informal attendance, or one trusted platform runs the whole order and participants do not need portable proof.

## Support in v1

**Available in current v1:** Independent point-to-OKRW conversions. Each conversion settles on its own.

**Requires an extension (proposed):** Conditional confirmation, distinct-participant counting, KRW payments and longer approval windows are proposed. v1 quotes last at most 3,600 seconds. The sample contains two of the three required participants, so it is still pending. The merchant counts authenticated distinct participants, rejects duplicate orders from the same participant, and requires a new signature if price or conditions change. Partial payment failures need reconciliation and refunds; signatures alone do not make several KRW payments atomic.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [v1.json](./v1.json): related operations using existing v1 quotes, approvals, mandates or revocations.
- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "group-order-alice",
  "partnerId": "demo-shop-app",
  "messageType": "ProposedGroupOrder",
  "terms": {
    "orderId": "demo-group-001",
    "itemId": "demo-hoodie-m",
    "quantity": "1",
    "currency": "KRW",
    "amount": "20000",
    "recipient": "0x000000000000000000000000000000000000c001",
    "minimumParticipants": "3",
    "confirmationDeadline": 1800259200,
    "onFailure": "cancel_without_charge"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800259200,
  "quoteHash": "0xfbbd2c486fd35ba633d7bf72543fcd036500d177bc44e4ccda004f70d6627904"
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
    "ProposedGroupOrder": [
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
        "name": "orderId",
        "type": "string"
      },
      {
        "name": "itemId",
        "type": "string"
      },
      {
        "name": "quantity",
        "type": "uint256"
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
        "name": "minimumParticipants",
        "type": "uint256"
      },
      {
        "name": "confirmationDeadline",
        "type": "uint256"
      },
      {
        "name": "onFailure",
        "type": "string"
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
  "primaryType": "ProposedGroupOrder",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d003",
    "salt": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff"
  },
  "message": {
    "quoteHash": "0xfbbd2c486fd35ba633d7bf72543fcd036500d177bc44e4ccda004f70d6627904",
    "partnerIdHash": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "participant",
    "orderId": "demo-group-001",
    "itemId": "demo-hoodie-m",
    "quantity": "1",
    "currency": "KRW",
    "amount": "20000",
    "recipient": "0x000000000000000000000000000000000000c001",
    "minimumParticipants": "3",
    "confirmationDeadline": 1800259200,
    "onFailure": "cancel_without_charge",
    "nonce": "1009",
    "deadline": 1800259200
  }
}
```

## First experiment

Collect non-payment commitment signatures from ten people registering for an event.
