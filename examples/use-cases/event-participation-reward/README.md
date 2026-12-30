# 7. On-site participation reward

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

At an exhibition or training session, a participant shares selected information in exchange for a reward. The participant needs to see what is shared, with whom, and for how long.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | Booth or course app | Records attendance, for example after a QR check-in |
| Approver | The participant | Approves the data disclosure and reward together |
| Settler | Organizer or sponsor's server | Verifies attendance, stores only agreed data and credits the reward |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Event app
    participant W as Participant wallet
    participant S as Organizer server
    participant P as Named data recipient
    R->>S: Record attendance and request a reward offer
    S->>W: Show data fields, purpose, retention and reward
    W->>S: Participant approves or declines
    S->>P: Send only approved fields to the stated recipient
    S->>W: Credit the reward once and issue a receipt
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

## Why the owner signs

Attendance does not by itself mean consent to share contact details or receive marketing. The participant controls the disclosure, and the sponsor can check that consent belongs to that participation.

## When a server alone is enough

Check-in and reward are handled by one event organizer, no personal data leaves that organization, and an ordinary consent screen is sufficient.

## Support in v1

**Available in current v1:** No direct support for data-sharing consent or issuing a reward. A revocation can reject an unused v1 conversion approval, but it does not erase shared personal data.

**Requires an extension (proposed):** Data consent, field-level disclosure, retention and reward issuance are proposed. The sample lists field names only and contains no personal data values. The participant can decline. Withdrawal and deletion need a separate process because a previous signature cannot be undone at recipients that already received the data. Do not publish personal data or its identifying hashes on a public chain.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "event-participation-reward-participation",
  "partnerId": "demo-content-app",
  "messageType": "ProposedParticipationReward",
  "terms": {
    "eventId": "demo-expo-001",
    "participationId": "demo-participation-001",
    "sharedFields": [
      "displayName"
    ],
    "dataRecipient": "0x000000000000000000000000000000000000c001",
    "purpose": "issue_session_certificate",
    "retentionDays": "7",
    "marketingConsent": false,
    "currency": "DEMO",
    "amount": "200",
    "rewardRecipient": "0x000000000000000000000000000000000000a001"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x937783ab756c330c8fc7f7f118456a9cc3d69208d3d524f05b66ef927804efcb"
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
    "ProposedParticipationReward": [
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
        "name": "participationId",
        "type": "string"
      },
      {
        "name": "sharedFields",
        "type": "string[]"
      },
      {
        "name": "dataRecipient",
        "type": "address"
      },
      {
        "name": "purpose",
        "type": "string"
      },
      {
        "name": "retentionDays",
        "type": "uint256"
      },
      {
        "name": "marketingConsent",
        "type": "bool"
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
        "name": "rewardRecipient",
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
  "primaryType": "ProposedParticipationReward",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d002",
    "salt": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82"
  },
  "message": {
    "quoteHash": "0x937783ab756c330c8fc7f7f118456a9cc3d69208d3d524f05b66ef927804efcb",
    "partnerIdHash": "0x63204bdb1ffe3d005c59e3aded9110634c5f2c944e5bd638fbbf274a4d31bf82",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "participant",
    "eventId": "demo-expo-001",
    "participationId": "demo-participation-001",
    "sharedFields": [
      "displayName"
    ],
    "dataRecipient": "0x000000000000000000000000000000000000c001",
    "purpose": "issue_session_certificate",
    "retentionDays": "7",
    "marketingConsent": false,
    "currency": "DEMO",
    "amount": "200",
    "rewardRecipient": "0x000000000000000000000000000000000000a001",
    "nonce": "1017",
    "deadline": 1800003600
  }
}
```

## First experiment

Run QR check-in and non-cash rewards at an internal seminar and observe how often participants decline to share data.
