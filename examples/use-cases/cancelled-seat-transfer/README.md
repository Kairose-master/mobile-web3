# 5. Passing on a cancelled seat

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

A reservation holder cannot attend a lecture or performance. A waitlisted person can take the seat at a fixed price set or limited by the organizer.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | Organizer's booking app | Finds the next waitlisted person and creates matching terms |
| Approver | The current holder and the waitlisted recipient | Both sign the same reservation, seat and price |
| Settler | Organizer's booking server and payment provider | Checks transfer rules, settles payment and reassigns the seat |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Booking app
    participant W as Holder and recipient wallets
    participant S as Booking server
    participant P as Payment provider
    R->>S: Offer a cancelled reservation to the waitlist
    S->>W: Show the same seat and fixed price to both people
    W->>S: Holder and waitlisted recipient each sign
    S->>P: Check organizer rules and settle if both signatures are valid
    S->>W: Reassign the reservation once and issue receipts
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

Neither the holder nor an intermediary should redirect the seat or charge more than agreed. The organizer needs evidence that both people accepted the same transfer.

## When a server alone is enough

The user simply cancels and the organizer refunds them and assigns the seat to the next person, which is the normal single-platform flow.

## Support in v1

**Available in current v1:** An independent point conversion that could send OKRW from the recipient to the holder. It does not identify or transfer a reservation.

**Requires an extension (proposed):** Joint signatures, reservation terms and organizer approval are proposed. The organizer allows transfers only where its rules permit them, rejects prices above face value, and checks waitlist eligibility. It must atomically mark the original reservation as transferred so it cannot be transferred twice. Payment failure and transfer failure need a recovery procedure.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [v1.json](./v1.json): related operations using existing v1 quotes, approvals, mandates or revocations.
- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "cancelled-seat-transfer-seat",
  "partnerId": "demo-content-app",
  "messageType": "ProposedSeatTransfer",
  "terms": {
    "eventId": "demo-lecture-001",
    "reservationId": "demo-reservation-001",
    "seatId": "B-12",
    "currency": "KRW",
    "amount": "15000",
    "facePrice": "15000",
    "seller": "0x000000000000000000000000000000000000a001",
    "buyer": "0x000000000000000000000000000000000000a002",
    "organizerApprovalRequired": true
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x3516f3c5af0faa045c5a5c74c19b4027c7031143fcf972de8b7c8390b715c972"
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
    "ProposedSeatTransfer": [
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
        "name": "eventId",
        "type": "string"
      },
      {
        "name": "reservationId",
        "type": "string"
      },
      {
        "name": "seatId",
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
        "name": "facePrice",
        "type": "uint256"
      },
      {
        "name": "seller",
        "type": "address"
      },
      {
        "name": "buyer",
        "type": "address"
      },
      {
        "name": "organizerApprovalRequired",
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
  "primaryType": "ProposedSeatTransfer",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d002",
    "salt": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82"
  },
  "message": {
    "quoteHash": "0x3516f3c5af0faa045c5a5c74c19b4027c7031143fcf972de8b7c8390b715c972",
    "partnerIdHash": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "seller",
    "eventId": "demo-lecture-001",
    "reservationId": "demo-reservation-001",
    "seatId": "B-12",
    "currency": "KRW",
    "amount": "15000",
    "facePrice": "15000",
    "seller": "0x000000000000000000000000000000000000a001",
    "buyer": "0x000000000000000000000000000000000000a002",
    "organizerApprovalRequired": true,
    "nonce": "1012",
    "deadline": 1800003600
  }
}
```

## First experiment

Use 20 free meetup reservations to test transfers and protection against duplicate transfers.
