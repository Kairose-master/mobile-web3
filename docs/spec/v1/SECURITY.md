# Security and Privacy Considerations

Threat model for the [Mobile-Web3 App2App Protocol v1](./SPEC.md). This document explains the reasons behind the rules in SPEC.md, which remains the normative text.

> **Not production-audited.** The protocol, reference code and contracts have not been externally audited. Do not use them with real funds. To report a vulnerability, follow the [security policy](../../../SECURITY.md).

## Contents

- [Assets and assumptions](#assets-and-assumptions)
- [STRIDE summary](#stride-summary)
- [Threats in detail](#threats-in-detail)
- [Privacy](#privacy)
- [Known gaps in this repository](#known-gaps-in-this-repository)
- [Deployment checklist](#deployment-checklist)

## Assets and assumptions

**What is protected:** owner signing keys, point balances, OKRW in pools and escrow, the owner's intent, partner signing keys, webhook secrets, and the link between a user and a wallet.

**What is assumed:**

- The Owner Signer and the device it runs on are not compromised, and the owner reads what it shows.
- keccak256, secp256k1, Ed25519, HMAC-SHA256 and TLS are secure.
- The chain reaches finality after the number of confirmations that the partner has chosen.
- The partner keeps honest balances. The protocol gives evidence of what a partner said, but cannot force it to pay.

**What is not assumed:** that the agent, its model, its prompts, its tools or the relayer behave correctly.

## STRIDE summary

| Category | Example | Main controls | SPEC.md |
| :--- | :--- | :--- | :--- |
| **Spoofing** | Agent pretends to have approval; forged webhook | Owner signature, caller authentication, webhook HMAC | 5, 10.1.2, 11 |
| **Tampering** | Relayer changes the recipient or amount | All terms are in the signed message and compared with the stored quote | 4.4, 5.2, 6.4 |
| **Repudiation** | Owner or partner denies a conversion | Signed approvals, signed receipts, hash-chained log | 13 |
| **Information disclosure** | Balance probing; user and wallet linked on-chain | Access checks, pseudonymous IDs, off-chain storage | 10.1.2, 13.3 |
| **Denial of service** | Quote flooding; draining an agent's window | Rate limits, short quotes, body limits | 6.2, 12 |
| **Elevation of privilege** | Agent widens its own mandate | Only the owner can sign mandates; the most restrictive rule applies | 7.4 |

## Threats in detail

### Prompt injection and rogue agents

**Threat.** Text in a web page, message or tool result tells the agent to convert everything to an attacker's address. Alternatively, the agent itself is malicious.

**Controls.**

- The agent can only request. It has no key and no signing tool.
- The approval names the exact amount, recipient, partner and expiry. A changed request does not verify.
- Mandates cap each conversion and the total over a window, in addition to approval.
- Revocation stops later requests.

**Remaining risk.** An injected agent can still present a harmful but valid quote and persuade the owner to sign it. The signer must build its display from the signed data, never from the agent's explanation, and should highlight new recipients. Many approval prompts in a short time cause fatigue, so signers and partners should limit their rate.

An agent with shell or file access can bypass key separation if it can read the key file. Keep the key under another OS account, on another device or in hardware.

### Compromised relayer or coordinator

**Threat.** The component that carries requests changes, repeats, delays or drops them.

**Controls.** Changing signed terms invalidates the signature. Nonce and conversion ID checks stop on-chain replay, and the deadline limits delays. The partner also compares the request with the stored quote and applies its off-chain quote and idempotency checks.

`OkrwConversionPool` rejects outbound approvals from owners not registered for the approval's `partnerIdHash`. Only the issuer or the designated partner registrar can manage the binding from `(partnerIdHash, owner)` to a nonzero `accountIdHash`. A stolen coordinator key alone cannot register an attacker-controlled EOA and use it to authorize a payout. The coordinator must submit a valid approval from an owner already registered for that partner.

**Remaining risk.**

- A relayer can always refuse service.
- The pool does not verify off-chain point balances or check `quoteHash` against the partner's ledger. A compromised coordinator can still submit an otherwise valid approval from a registered owner without performing those checks. Keep issuer and partner registrar keys separate from the hot coordinator key; if registration authority is also compromised, the registry no longer blocks attacker-controlled owners from being added.
- The [current Maroo testnet pool](../../deployments/maroo-testnet.md) has no unsigned `settle` function. The [old contract](../../deployments/maroo-testnet.md#old-contract-retired) is retired in this repository but still exists on-chain, and its coordinator can still pay without any owner signature. Do not use or fund it.

### Signature replay across conversions, partners and chains

| Reuse attempt | Stopped by |
| :--- | :--- |
| Same approval again | Used nonce, single-use quote, unique `conversionId` |
| Same approval at another partner | `domain.salt` and `partnerIdHash` |
| Same approval on another chain or contract | `chainId` and `verifyingContract` |
| Approval used as a mandate or revocation | Separate EIP-712 types |
| v1 signature in v2 | EIP-712 domain version |

Verifiers must build the expected domain from their own configuration. Using the domain supplied in the message removes this protection.

A contract should calculate the domain separator with the current `block.chainid`, so that signatures are not valid on both sides of a chain fork. Partners that share a chain and contract may also share a nonce space, so owners should use random nonces.

### Signature malleability

**Threat.** For any ECDSA signature `(r, s, v)`, a second valid signature exists for the same message. Systems that identify a request by its signature can then be made to process it twice.

**Controls.** EOA signature verification rejects high `s` values and `v` values other than 27 or 28. Replay protection uses the nonce and `conversionId`, never the signature bytes. For JSON, the RFC 8785 canonical form prevents two encodings of one object from having different hashes, and duplicate member names are rejected.

### Smart contract wallet signatures (ERC-1271)

The pool accepts variable-length signatures from registered, deployed ERC-1271 wallets when the wallet returns `0x1626ba7e` for the EIP-712 approval digest. The wallet decides which signature bytes are valid; the pool enforces the same domain, nonce, conversion ID and deadline checks as for EOAs. Wallet policy can change between an off-chain check and settlement, so off-chain verification does not guarantee the on-chain result.

With a `publicClient`, `@mobile-web3/protocol` verifies ERC-1271 and counterfactual ERC-6492 signatures off-chain. The pool does not deploy wallets or unwrap ERC-6492 signatures. A counterfactual wallet must be deployed on the settlement chain before the pool can accept a signature through ERC-1271.

### Webhook spoofing and replay

**Threat.** An attacker sends a false `SETTLED` event, or repeats a real one.

**Controls.** The HMAC covers the timestamp and raw body. Receivers compare in constant time, allow at most 300 seconds of difference and deduplicate by event ID. The ID and partner headers are not covered by the HMAC, so they must be compared with the body.

**Remaining risk.** HMAC uses a shared secret, so a receiver could forge an event itself. An event is not evidence for third parties. Use the signed receipt for that, and read the conversion before releasing value.

Producers also need protection from server-side request forgery. Send only to registered URLs, do not follow redirects, and block private addresses after DNS resolution.

### Race conditions on balances and holds

**Threat.** Several requests pass the balance or limit check before any of them records its effect (time of check to time of use).

**Controls.**

- The balance check and hold are one atomic operation, for example a conditional update in one database transaction.
- The nonce, quote and mandate spend are recorded in the same transaction that creates the conversion.
- Expiry and revocation are checked again just before the hold or escrow.
- Unique database constraints protect `conversionId`, the nonce and each balance operation.

A lock in one process is not enough when several instances run.

### Inbound escrow front-running

**Threat.** If an inbound escrow is keyed only by `conversionId`, another payer can reserve that ID before the intended deposit and block the conversion.

**Controls.** The pool keys inbound escrows by `keccak256(abi.encode(payer, conversionId))`. Only the named payer or the trusted coordinator (for sponsored deposits) may fund that pair. Merely separating storage keys would not protect a payer if anyone could deposit in their name. Release, refund and status lookup require both fields, refunds pay the recorded payer, and repeating a deposit for the same pair is rejected. Consumers must also filter inbound events by both indexed fields.

**Remaining risk.** A compromised coordinator can still fund a pair on a payer's behalf or exercise its existing release and refund authority. Pending escrows on an older deployment must be reconciled there using its original ABI; the new key does not migrate them.

### Unknown settlement outcome

**Threat.** A payout times out, the partner returns the points, and the payout then confirms. The value has been paid twice.

**Controls.** The conversion stays in `SETTLING` until it is reconciled. A timeout is never treated as a failure. Payouts use `conversionId` as an on-chain uniqueness key, and partners wait for enough confirmations to survive a reorganization.

### Key compromise and rotation

| Key | Effect if stolen | Response |
| :--- | :--- | :--- |
| Owner key | Attacker can approve conversions for that owner | Unlink the address at every partner, revoke mandates, invalidate nonces on-chain, move funds |
| Partner receipt key | Forged receipts. No direct movement of value | Mark `revoked` at once, publish a new key, compare receipts with the audit log |
| Coordinator key | Valid registered-owner approvals can be submitted without off-chain balance or quote checks | Pause the contract, replace the coordinator, reconcile |
| Issuer or partner registrar key | Unauthorized owner bindings can be added within that key's scope | Pause settlement, replace compromised authority and revoke unauthorized bindings |
| Webhook secret | Forged events | Replace the secret, read affected conversions again |
| API credential | Data access and unwanted requests, but no approvals | Revoke it, review access logs |

An attacker with an owner's key can also sign revocations and mandates, so a partner needs a recovery process that does not depend on that key alone. Sensitive production keys belong in an HSM or a managed key service.

Do not rely on the timestamp in a receipt signed by a stolen key. The attacker chooses it.

### Rate and rounding abuse

**Threat.** Repeated small or round-trip conversions create value through rounding, bonuses or old rates.

**Controls.** Output is rounded down, quotes are short-lived and single-use, and bonus points cannot be converted back. Partners should also test that no round trip returns more than it started with, and set a minimum amount.

### x402 payments

Service fees do not go through owner approval. An injected agent could spend its payment wallet on repeated fees. Give that wallet a small balance, a maximum price and a list of allowed payees. This binding is a demo and has had less review than the rest of the protocol.

### Supply chain

A malicious dependency, MCP server or tool in the signer's environment can defeat every control here. Keep the Owner Signer small and separate, pin its dependencies, and give it no network access where possible.

## Privacy

### Data minimization

- `userId` should be a random pseudonym for each partner relationship. It must not be an email address, phone number, account number or national identifier.
- An unsalted hash of such a value is not anonymous, because it can be guessed. This also applies to `partnerIdHash` and `agentIdHash`: they separate domains and do not hide the original value.
- `reason`, `detail`, `Idempotency-Key` and webhook `data` must not contain personal data.
- Quotes and receipts together reveal habits and balances. Treat them as personal data even without a name.

### User and wallet mapping

The link between `userId` and an owner address identifies a person's wallet and its public history. Partners should:

- store it in a separate, encrypted store with its own access control and access log;
- not return it in the manifest, balances or errors;
- let owners use a separate address for each partner, because a shared address allows partners to link the same person;
- make failures for unknown and forbidden users look the same.

Receipts contain `owner` and `recipient`. Do not publish receipts, and use identifiers that cannot be guessed.

### On-chain and off-chain data

| Data | Location | Reason |
| :--- | :--- | :--- |
| `userId`, quotes, agent IDs, contact data | Off-chain only | Personal, and might need to be erased |
| Raw `userId` and its wallet mapping | Off-chain only, stored separately | Identifies the person |
| Registry binding `(partnerIdHash, owner) -> accountIdHash` | On-chain | Publicly links a partner and an owner address. Do not derive `accountIdHash` from guessable personal data |
| Owner, recipient, amount, nonce, `conversionId`, `partnerIdHash` | On-chain when settling on-chain | Needed for verification. **Public and permanent** |
| `quoteHash`, `agentIdHash` | On-chain in transaction data | Public. Can be confirmed by anyone who has or guesses the input |
| Audit checkpoint hash | Optionally on-chain | Must not be derived from guessable personal data alone |

On-chain data cannot be erased. Owners should be told before they first settle on-chain which data will be public.

`quoteHash` covers `userId` and other fields that may be easy to guess. A long random `quoteId` makes it harder to confirm a guess.

### Retention and agents

- Delete expired quotes and unused approvals when they are no longer needed for replay protection or by law.
- Store personal data outside the hash-chained log so that it can be erased without breaking the chain.
- Data given to an agent may reach its model provider. Return only what the task needs, and do not give full transaction histories to an agent by default.

## Known gaps in this repository

| Gap | Effect |
| :--- | :--- |
| The reference server has no caller authentication by default, keeps state in memory, does not retry webhooks and has no audit log | Not deployable as is |
| Mandate limits are tracked in one process | Limits can be exceeded when several instances run |
| The pool does not check point balances or validate `quoteHash` against the partner's ledger | Partner checks remain necessary; see [Compromised relayer or coordinator](#compromised-relayer-or-coordinator) |
| `OwnerApproval` for inbound conversions is not verified on-chain | The deposit itself is the owner's on-chain act |
| Counterfactual ERC-6492 signatures are not supported on-chain | Deploy the wallet first and use a signature it accepts via ERC-1271 |
| MCP and A2A use v1 EIP-712 owner approvals but are not partner HTTP servers | The partner HTTP conformance suite does not certify these transports |

## Deployment checklist

- [ ] The agent cannot read the owner key, through any tool or file path.
- [ ] The signer shows terms taken from the signed data.
- [ ] The expected domain comes from configuration, not from the request.
- [ ] EOA signatures with high `s` or `v` other than 27 or 28 are rejected.
- [ ] Issuer and registrar keys are separate from the coordinator key, and owner bindings are registered and revoked through authenticated processes.
- [ ] Nonce, quote, mandate spend and conversion are written in one transaction.
- [ ] Holds and payouts are idempotent, and unknown outcomes are reconciled.
- [ ] Every endpoint except the manifest authenticates and authorizes its caller.
- [ ] Webhooks are verified over raw bytes, deduplicated and rechecked.
- [ ] Rate, per-user and global limits are active, and a stop switch has been tested.
- [ ] Key rotation and compromise procedures have been rehearsed.
- [ ] Audit checkpoints are stored where the partner's operators cannot change them.
- [ ] Contracts and services have had an independent audit.

## References

- [EIP-712: Typed structured data hashing and signing](https://eips.ethereum.org/EIPS/eip-712)
- [RFC 8785: JSON Canonicalization Scheme](https://www.rfc-editor.org/info/rfc8785/)
- [ERC-8004: Trustless Agents (draft, optional)](https://eips.ethereum.org/EIPS/eip-8004)
- [Model Context Protocol specification](https://modelcontextprotocol.io/specification/latest)
- [x402](https://github.com/coinbase/x402)
