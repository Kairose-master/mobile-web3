import { describe, expect, it } from "vitest";
import {
  IAGENT_PRECOMPILE_DEFAULT,
  IOKRW_PRECOMPILE_DEFAULT,
  MAROO_TESTNET,
  MAROO_TESTNET_ENV,
  OKRW_DECIMALS,
  TESTNET_RESET_NOTICE,
  loadMarooConfigFromEnv,
} from "../index.js";

describe("MAROO_TESTNET", () => {
  it("has the values from after the 2026-12-30 reset", () => {
    expect(MAROO_TESTNET.chainId).toBe(0x3e9005);
    expect(MAROO_TESTNET.cosmosChainId).toBe("maroo-testnet-2");
    expect(MAROO_TESTNET.nativeCurrency).toMatchObject({ symbol: "tOKRW", decimals: OKRW_DECIMALS });
    expect(MAROO_TESTNET.precompiles).toEqual({
      okrw: "0x0410000000000000000000000000000000001000",
      pcl: "0x0410000000000000000000000000000000002000",
      agent: "0x0410000000000000000000000000000000004000",
    });
    expect(TESTNET_RESET_NOTICE).toContain(String(MAROO_TESTNET.chainId));
  });

  it("supplies the default precompile addresses", () => {
    expect(IOKRW_PRECOMPILE_DEFAULT).toBe(MAROO_TESTNET.precompiles.okrw);
    expect(IAGENT_PRECOMPILE_DEFAULT).toBe(MAROO_TESTNET.precompiles.agent);
  });

  it("uses the variable names that loadMarooConfigFromEnv reads", () => {
    const registry = "0x8004000000000000000000000000000000000001";
    const config = loadMarooConfigFromEnv({
      [MAROO_TESTNET_ENV.chainId]: String(MAROO_TESTNET.chainId),
      [MAROO_TESTNET_ENV.rpcUrl]: MAROO_TESTNET.rpcUrl,
      [MAROO_TESTNET_ENV.conversionPoolAddress]: registry,
      MAROO_OKRW_ADDRESS: MAROO_TESTNET.precompiles.okrw,
      MAROO_PCL_ADDRESS: MAROO_TESTNET.precompiles.pcl,
      MAROO_IDENTITY_REGISTRY_ADDRESS: registry,
      MAROO_REPUTATION_REGISTRY_ADDRESS: registry,
    });
    expect(config).toMatchObject({ chainId: 4100101, rpcUrl: MAROO_TESTNET.rpcUrl, conversionPoolAddress: registry });
  });
});
