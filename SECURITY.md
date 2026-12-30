# Security Policy

mobile-web3 is an experimental prototype. It has **not been independently audited**. Do not use it with mainnet funds or anything else of real value.

## Supported versions

| Version | Supported |
| :--- | :--- |
| Latest `main` (0.1.x) | Yes |
| Older commits and forks | No |

Fixes are made on `main` and are not backported.

## Report a vulnerability

**Do not open a public issue, discussion, or pull request for a security bug.**

Report it through GitHub Private Vulnerability Reporting:

1. Open [a new private report](https://github.com/Kairose-master/mobile-web3/security/advisories/new), or choose **Report a vulnerability** on the repository's Security tab.
2. Include the affected commit and component, the impact, and steps to reproduce it. A small proof of concept helps.
3. Leave out real private keys, approval tokens, and personal data.

If the private form is unavailable, open an issue that says only that you need a private security contact. Do not include any details of the vulnerability.

This is a small volunteer project, so we cannot promise a response time or offer a bug bounty. We will discuss the fix and disclosure timing with you in the private report. Please keep the details private until a fix is available.

## Scope

We are especially interested in:

- **Owner approval:** forging, replaying, or altering an approval; an agent approving its own request; bypassing spending limits; exposing the owner's signing key
- **Information-flow control (IFC) policy:** getting sensitive data or a value transfer past the policy
- **x402 facilitator:** accepting an invalid, expired, or reused payment proof
- **Solidity pool contract (`OkrwConversionPool.sol`):** unauthorized settlement, release, or refund; reentrancy; locked or lost funds
- **Conversion coordinator, A2A, and MCP server:** double execution, replay, or authorization bypass
- **Phone control:** bypassing the allowlist or lock-screen check

Out of scope:

- Limitations already documented in the README, unless you can show further impact
- Vulnerabilities only in a third-party dependency, which should go to that project; do tell us if mobile-web3 makes them exploitable
- Anvil's public development keys used in tests
- Tests against systems or funds you do not own or have permission to use
