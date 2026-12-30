## Summary

<!-- What changed, and why? Link related issues. -->

## Testing

<!-- List the commands you ran. Explain any skipped tests. -->

## Checklist

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes, and I added or updated tests for behavior changes
- [ ] `pnpm test:contracts` and the Anvil E2E tests pass (contract or settlement changes)
- [ ] No private keys, tokens, `.env` files, or personal data are included
- [ ] Docs and `CHANGELOG.md` are updated where users are affected

## Security impact

- [ ] None
- [ ] Changes owner approval, spending limits, or IFC policy
- [ ] Changes settlement, the x402 facilitator, or the Solidity contract

<!-- If you checked either of the last two, describe the risk and how it is tested.
Do not disclose an unfixed vulnerability here. See SECURITY.md. -->
