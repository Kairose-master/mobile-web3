<script setup>
import { withBase } from 'vitepress'
</script>

# mobile-web3

**Agents request conversions. Only owners approve them.**

mobile-web3 is an open-source App2App SDK for moving value between fictional partner apps and a KRW stablecoin. It converts loyalty points to OKRW and back. On Maroo testnet the native coin is tOKRW; the scripted iOS demo uses local Anvil instead.

[Run the local simulation and integrate an app →](./tutorial.md)

## The flow in 30 seconds

1. **Request.** The agent asks the partner for an exact quote. A quote does not move value.
2. **Review.** The owner checks the direction, amounts, rate, recipient and expiry. Approving signs a one-time v1 EIP-712 `OwnerApproval`; rejecting signs nothing.
3. **Settle or refuse.** The partner checks the stored quote, approval and spending limits. For on-chain outbound conversions, the pool checks the signature, nonce and conversion ID before paying the signed recipient.

## What the agent can never do

The current outbound pool has no unsigned payout function. The agent cannot settle without the named owner's signature, change the signed terms, or spend the same approval twice. The protocol does not expose the owner's key. Keep both the owner and coordinator keys out of the agent's reach: the contract has no owner registry and relies on the trusted coordinator to submit the right owner's approval. See the [security model](./security.md).

::: warning Prototype only
This independent Apache-2.0 project is not affiliated with, endorsed by, or sponsored by Maroo. Partners are fictional. Chain settlement has been exercised only on local Anvil and Maroo testnet. There is no external audit; do not use real funds or mainnet. The reference App2App flows and bundled MCP server keep balances, quotes and approvals in memory. Restarting loses that state.
:::

## Explore

- [Architecture](./architecture.md): signer, coordinator, partner and pool.
- [MCP](./mcp.md), [A2A](./a2a.md) and [MeshKit](./meshkit.md): different ways to bring a request to the partner.
- [Maroo testnet](./maroo-testnet.md): network settings and recorded deployments.
- [TypeScript API](/api/) and [GitHub source](https://github.com/Kairose-master/mobile-web3).
- <a :href="withBase('/book/')" target="_self">Book (Korean)</a>: 『모바일 웹3 아키텍처』, first Korean edition, by Jinu Jang (장진우).
