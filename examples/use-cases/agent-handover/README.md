# 8. Handing over to a new AI assistant

[한국어](./README.ko.md) · [All use cases](../README.md)

> Illustrative example only. This is not an actual partnership or service, and it is not legal or regulatory advice.

## Problem

A user replaces one AI assistant with another. The old assistant's permissions must end across connected apps, and the new assistant must receive only the permissions the user chooses.

## Participants

| Role | Participant | Responsibility |
| :--- | :--- | :--- |
| Requester | The user's wallet, initiated by the user | Lists existing permissions across connected apps |
| Approver | The user | Approves revocations and the new assistant's limited permissions |
| Settler | Each connected app's server | Applies the change and disables the old assistant's credentials |

## Proposed flow

```mermaid
sequenceDiagram
    participant R as Wallet inventory
    participant W as User approval
    participant S as Handover coordinator
    participant P as Connected apps
    R->>S: Provide existing assistant permissions
    S->>W: Show revocations and new permissions for every app
    W->>S: User approves the handover
    S->>P: Revoke old mandates, outstanding approvals and credentials at every app
    S->>P: Apply new permissions only if all revocations are confirmed
    S->>W: Report completion or pause with the incomplete state
```

The diagram describes the proposed scenario. Settlement defaults to existing servers and Korean won; a blockchain is optional. Before executing, each settler verifies the expected signers, domain, terms, expiry and unused nonces, and rejects requests that fail any check.

The handover coordinator only relays messages. In a real deployment the wallet could send the approved changes directly to each connected app.

## Why the owner signs

An assistant must not expand or transfer its own permissions. Only the user can decide which apps the old assistant loses access to and what the new one may request.

## When a server alone is enough

Both assistants work inside one service, which can replace permissions and revoke sessions in a single database transaction.

## Support in v1

**Available in current v1:** Level 2: separate owner-signed revocations of individual mandates and approvals, and separate new mandates for each partner.

**Requires an extension (proposed):** One signature covering several apps, permissions other than conversion, and coordinated handover are proposed. The wallet must display the full list of partner changes behind partnersHash; each partner must verify that the list it receives matches that hash and that it is the intended partner. Revoking a mandate alone must not be assumed to revoke separately issued approvals, so the sample revokes outstanding approvals too. Each app also disables the old assistant's access credentials. If any app is unavailable, keep revocations in place, grant nothing new, and show the incomplete state. Conversions already held or settled cannot be undone by revocation.

## Samples

All samples are unsigned. Addresses are synthetic placeholders, and timestamps are fixed fixtures starting at 1800000000. Do not submit them to a live service. See the [common sample notes](../README.md#reading-the-samples).

- [v1.json](./v1.json): related operations using existing v1 quotes, approvals, mandates or revocations.
- [proposed.json](./proposed.json): quotes and EIP-712 typed data for the full scenario, marked as proposed.

The first proposed quote and its corresponding approval data are shown below.

```json
{
  "status": "proposed",
  "quoteId": "agent-handover-handover",
  "partnerId": "demo-reading-app",
  "messageType": "ProposedAgentHandover",
  "terms": {
    "handoverId": "demo-handover-001",
    "oldAgentId": "agent.old",
    "newAgentId": "agent.new",
    "partners": [
      {
        "partnerId": "demo-reading-app",
        "revokeMandateId": "0x27a381b3d123570c57b38b47d635329e262a8dca88953276a2f244c0b2c85249",
        "revokeApprovalIds": [
          "0xc3e2092826ae0773137f4a432fc0787f1e797aa1a7c000575100fac0586c13e3"
        ],
        "grantScopes": [
          "balance:read",
          "quote:request"
        ],
        "currency": "KRW",
        "maxPerRequest": "1000",
        "expiresAt": 1800604800
      },
      {
        "partnerId": "demo-content-app",
        "revokeMandateId": "0x05fea3420a570dc6e7cf01c711b028dc32ce85adbb0db9b581c4f3b11cc62d20",
        "revokeApprovalIds": [
          "0xc56fa5b0d1c8de44a37237136795fc96a719ec082311b3daa98176228e0f75ec"
        ],
        "grantScopes": [
          "balance:read",
          "quote:request"
        ],
        "currency": "KRW",
        "maxPerRequest": "1000",
        "expiresAt": 1800604800
      }
    ],
    "order": "revoke_all_before_grant_any"
  },
  "issuedAt": 1800000000,
  "expiresAt": 1800003600,
  "quoteHash": "0x347689567b6946176a48421a6763a924b6f84512d35972b0672c158251ae36cc"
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
    "ProposedAgentHandover": [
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
        "name": "handoverId",
        "type": "string"
      },
      {
        "name": "oldAgentId",
        "type": "string"
      },
      {
        "name": "newAgentId",
        "type": "string"
      },
      {
        "name": "partnersHash",
        "type": "bytes32"
      },
      {
        "name": "order",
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
  "primaryType": "ProposedAgentHandover",
  "domain": {
    "name": "MobileWeb3App2AppProposed",
    "version": "proposed",
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000d001",
    "salt": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8"
  },
  "message": {
    "quoteHash": "0x347689567b6946176a48421a6763a924b6f84512d35972b0672c158251ae36cc",
    "partnerIdHash": "0x7d5c9abe1afae1e0aa16417107f701619fc5b473689d57f156764fef92a225a8",
    "signer": "0x000000000000000000000000000000000000a001",
    "signerRole": "owner",
    "handoverId": "demo-handover-001",
    "oldAgentId": "agent.old",
    "newAgentId": "agent.new",
    "order": "revoke_all_before_grant_any",
    "partnersHash": "0x910bd800149c8cbb4b81cef6cfbb7caec1e3ac0a907607a472e44ece5504d334",
    "nonce": "1024",
    "deadline": 1800003600
  }
}
```

## First experiment

Register mandates at three fictional partners and verify that every request from the old assistant is refused during and after switching to the new one.
