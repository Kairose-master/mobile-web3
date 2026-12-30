# Sourced by build.sh and test/run.sh. Sets NETWORK, NETWORK_LABEL and NETWORK_FLAG from MW3_WALLET_NETWORK.
# The network is compiled into the wallet; nothing can change it at run time.
NETWORK="${MW3_WALLET_NETWORK:-anvil}"
case "$NETWORK" in
  anvil) NETWORK_LABEL="local Anvil, chain 31337"; NETWORK_FLAG="-DMW3_NETWORK_ANVIL" ;;
  maroo) NETWORK_LABEL="Maroo testnet, chain 4100101"; NETWORK_FLAG="-DMW3_NETWORK_MAROO" ;;
  *) echo "error: unknown MW3_WALLET_NETWORK '$NETWORK'; use 'anvil' (default) or 'maroo'" >&2; exit 1 ;;
esac
