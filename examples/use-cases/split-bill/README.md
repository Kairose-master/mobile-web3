# 6. Splitting a shared bill

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

One person paid for a trip or a group dinner. An agent divides the receipt, and every other participant approves only their own share.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | Expense-splitting agent or the person who paid | Divides the receipt into individual shares |
| Approver | Each participant | Approves their own amount and the person to repay |
| Settler | Payment provider or organizer's settlement server | Transfers each approved share separately |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Splitting agent
    participant W as Participant wallets
    participant S as Settlement server
    participant P as KRW payment provider
    R->>S: Send a breakdown of the shared receipt
    S->>W: Show each participant their share and recipient
    W->>S: Each participant approves or disputes their share
    S->>P: Transfer each approved share to the original payer
    S->>W: Return an individual receipt; leave disputed shares unpaid
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

The payer or the agent must not change another person's share or recipient after approval. One participant cannot approve a debt for another.

## When a server alone is enough

A few friends split a small bill in their usual messenger or banking app and do not need an independent approval record.

## Support in v1

**Available in current v1:** Independent point conversions to the payer's address. They do not bind the receipt or its items.

**Requires an extension (proposed):** KRW repayment and receipt-specific approval are proposed. Alice paid KRW 30,000, including her own KRW 10,000 share. Bob and Carol approve only KRW 12,000 and KRW 8,000. Each share is independent, so a dispute does not block the others. The wallet must let the participant inspect the receipt whose hash is included. The fictional receipt is stored in the sample for this purpose; real receipts should be private and shared only as needed.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [v1.json](./v1.json): related operations using existing v1 quotes, approvals, mandates or revocations.
- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "split-bill-bob",
  "partnerId": "demo-shop-app",
  "messageType": "ProposedSplitBill",
  "terms": {
    "receiptId": "demo-dinner-001",
    "receiptHash": "0x5883e5b1ff48015e2a210c7a6cce652be5c63e872a3a599e29203e9f73e2755d",
    "totalAmount": "30000",
    "lineItems": [
      "meal-set-and-drink"
    ],
    "currency": "KRW",
    "amount": "12000",
    "recipient": "0x000000000000000000000000000000000000a001"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0xbe3253bbfc029009a411250e97cd3dd78603a18f2f83e773c6bedc50c7b9e098"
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
    "ProposedSplitBill": [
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
        "name": "receiptId",
        "type": "string"
      },
      {
        "name": "receiptHash",
        "type": "bytes32"
      },
      {
        "name": "totalAmount",
        "type": "uint256"
      },
      {
        "name": "lineItems",
        "type": "string[]"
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
        "name": "nonce",
        "type": "uint256"
      },
      {
        "name": "deadline",
        "type": "uint256"
      }
    ]
  },
  "primaryType": "ProposedSplitBill",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d003",
    "salt": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff"
  },
  "message": {
    "quoteHash": "0xbe3253bbfc029009a411250e97cd3dd78603a18f2f83e773c6bedc50c7b9e098",
    "partnerIdHash": "0x97e930051062ac8747fb11eee7403f58553dd4bf168f9a981521c91a13bd61ff",
    "signer": "0x000000000000000000000000000000000000a002",
    "signerRole": "participant",
    "receiptId": "demo-dinner-001",
    "receiptHash": "0x5883e5b1ff48015e2a210c7a6cce652be5c63e872a3a599e29203e9f73e2755d",
    "totalAmount": "30000",
    "lineItems": [
      "meal-set-and-drink"
    ],
    "currency": "KRW",
    "amount": "12000",
    "recipient": "0x000000000000000000000000000000000000a001",
    "nonce": "1015",
    "deadline": 1800003600
  }
}
```

## First experiment

Have four people approve splits of five receipts and compare the number of disputes with splitting in a messenger.
