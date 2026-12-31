# Architecture

App2App moves value through typed calls, not through screen automation. `PartnerValueApp` owns the point ledger and terms. `ConversionCoordinator` ties a stored quote to policy, settlement, and the receipt. The owner signer runs outside the agent's trust boundary.

## Components

```mermaid
flowchart TB
  A[Agent or host] --> M[MCP server]
  A --> B[A2A binding]
  A --> K[MeshKit adapter]
  K --> H[Partner HTTP server]
  I[MW3 Partner on iOS] --> H
  I -. optional signed calls .-> K
  I <-->|Quote and approval| W[MW3 Wallet on iOS]
  A <-->|Quote and approval| O[Separate owner signer]
  M --> C[Conversion coordinator]
  B -->|Configured handlers| C
  H --> C
  C --> P[Partner points ledger]
  C --> L[Policy and approval verifier]
  C --> S[Settler]
  S --> X[Local simulator]
  S --> Y[Pool on Anvil or Maroo testnet]
```

The diagram groups integration paths; not every transport uses the same runtime. The bundled MCP server simulates settlement, A2A needs real handlers to do more than simulate, and MeshKit forwards requests to a partner HTTP server. In the iOS demos MW3 Wallet is the owner signer; the LLM agent demo is separate from the scripted two-app demo. Ed25519 authenticates transport or receipts, not owner approval.

## Outbound: quote to settlement

```mermaid
sequenceDiagram
  actor A as Agent
  participant C as Partner and coordinator
  actor O as Owner signer
  participant P as OkrwConversionPool
  A->>C: Request quote
  C-->>A: Exact quote and consent payload
  A->>O: Present exact quote
  alt Owner rejects
    O-->>A: No approval, nothing to settle
  else Owner approves
    O-->>A: Signed v1 EIP-712 OwnerApproval
    A->>C: Submit approval and idempotency key
    C->>C: Check stored quote, policy, limits, expiry and replay
    alt Checks fail
      C-->>A: Refused, no payout
    else Checks pass
      C->>C: Hold points
      C->>P: Submit signed approval as coordinator
      P->>P: Verify signature, nonce, conversion ID and pool limits
      P-->>C: Pay signed recipient on success
      C-->>A: Commit hold and return signed receipt
      Note over C,P: Reusing an approval cannot pay again. An identical idempotent retry can return the original result.
    end
  end
```

If settlement definitively fails, the coordinator can release the hold. An unknown outcome needs reconciliation, not an automatic refund. For inbound, the coordinator pays into the app pool and credits base points plus any in-app-only bonus; when escrow is used, it releases or refunds it based on the credit outcome. The Maroo testnet partner server is outbound-only and does not reverse conversions.

See the source architecture in [English](https://github.com/Kairose-master/mobile-web3/blob/main/docs/architecture.md) or [한국어](https://github.com/Kairose-master/mobile-web3/blob/main/docs/architecture.ko.md), and the [v1 specification](https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md).
