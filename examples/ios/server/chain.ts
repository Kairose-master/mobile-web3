/** Local Anvil and the real OkrwConversionPool. No real funds. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  parseEther,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import type { OwnerApprovalEnvelope } from "../../../packages/protocol/dist/index.js";

const CONTRACTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts");
const ARTIFACT = join(CONTRACTS_DIR, "out/OkrwConversionPool.sol/OkrwConversionPool.json");
const SETTLE = "settleOutboundWithOwnerApproval";

// TEST-ONLY: Anvil's published accounts #0 and #1. The owner's key is never here.
const issuer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const coordinator = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

const POOL_FUNDING = parseEther("5000"); // Anvil accounts start with 10,000.
const MAX_PER_TX = parseEther("2000");

export interface Settled {
  txHash: Hex;
  blockNumber: bigint;
}

/** `error` is null if the contract accepted the approval a second time. */
export interface ReplayResult {
  txHash: Hex;
  error: string | null;
}

export interface Chain {
  rpcUrl: string;
  chainId: number;
  contract: Address;
  balanceOf(address: Address): Promise<bigint>;
  registerOwner(partnerIdHash: Hex, owner: Address, accountIdHash: Hex): Promise<void>;
  settle(approval: OwnerApprovalEnvelope): Promise<Settled>;
  replay(approval: OwnerApprovalEnvelope): Promise<ReplayResult>;
}

function foundryBin(name: string): string {
  const installed = join(homedir(), ".foundry/bin", name);
  return existsSync(installed) ? installed : name;
}

function loadArtifact(): { abi: Abi; bytecode: Hex } {
  const read = () => {
    if (!existsSync(ARTIFACT)) return undefined;
    const { abi, bytecode } = JSON.parse(readFileSync(ARTIFACT, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
    const functions = new Set(abi.flatMap((item) => item.type === "function" ? [item.name] : []));
    return [SETTLE, "registerOwner", "registeredOwnerAccount"].every((name) => functions.has(name))
      ? { abi, bytecode: bytecode.object }
      : undefined;
  };
  const existing = read();
  if (existing) return existing;
  console.log("[chain] compiling contracts");
  const build = spawnSync(foundryBin("forge"), ["build"], { cwd: CONTRACTS_DIR, stdio: "inherit" });
  if (build.error) throw build.error;
  const built = read();
  if (build.status !== 0 || !built) throw new Error("forge build did not produce a usable OkrwConversionPool artifact");
  return built;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** `onAnvil` receives the child process at once, so the caller can stop it if startup fails. */
export async function startChain(onAnvil: (child: ChildProcess) => void): Promise<Chain> {
  const { abi, bytecode } = loadArtifact();
  const port = await freePort();
  const rpcUrl = `http://127.0.0.1:${port}`;
  const anvil = spawn(
    foundryBin("anvil"),
    ["--host", "127.0.0.1", "--port", String(port), "--chain-id", String(foundry.id), "--silent"],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  let spawnError: Error | undefined;
  anvil.once("error", (error) => (spawnError = error));
  onAnvil(anvil);

  const transport = http(rpcUrl, { retryCount: 0 });
  const client = createPublicClient({ chain: foundry, transport, pollingInterval: 100, cacheTime: 0 });
  const wallet = (account: typeof issuer) => createWalletClient({ account, chain: foundry, transport });
  const issuerWallet = wallet(issuer);
  const coordinatorWallet = wallet(coordinator);

  for (let attempt = 0; ; attempt++) {
    if (spawnError) throw new Error(`Could not start anvil: ${spawnError.message}`);
    if (anvil.exitCode !== null || anvil.signalCode !== null) throw new Error("anvil exited during startup");
    try {
      await client.getChainId();
      break;
    } catch (error) {
      if (attempt >= 100) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  console.log(`[chain] anvil ${rpcUrl} pid=${anvil.pid}`);

  const confirm = async (hash: Hex) => {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 30_000 });
    if (receipt.status !== "success") throw new Error(`Transaction reverted: ${hash}`);
    return receipt;
  };
  const deployment = await confirm(
    await issuerWallet.deployContract({ abi, bytecode, args: [issuer.address, coordinator.address, MAX_PER_TX] }),
  );
  const contract = deployment.contractAddress;
  if (!contract) throw new Error("Deployment returned no contract address");
  await confirm(await issuerWallet.writeContract({ address: contract, abi, functionName: "fund", value: POOL_FUNDING }));
  console.log(`[chain] OkrwConversionPool ${contract} deployed and funded`);

  const settleCall = ({ message: m, signature }: OwnerApprovalEnvelope) => {
    // viem rejects mixed-case addresses with a bad checksum. Lowercase encodes the same.
    const address = (value: Address) => value.toLowerCase() as Address;
    return {
      address: contract,
      abi,
      functionName: SETTLE,
      args: [
        {
          ...m,
          owner: address(m.owner),
          agent: address(m.agent),
          recipient: address(m.recipient),
          amountIn: BigInt(m.amountIn),
          amountOut: BigInt(m.amountOut),
          nonce: BigInt(m.nonce),
          deadline: BigInt(m.deadline),
        },
        signature,
      ],
    };
  };

  // Serialize the issuer's read/write sequence so concurrent retries don't both register.
  let registrations = Promise.resolve();

  return {
    rpcUrl,
    chainId: foundry.id,
    contract,
    balanceOf: (address) => client.getBalance({ address: address.toLowerCase() as Address }),

    registerOwner(partnerIdHash, owner, accountIdHash) {
      const done = registrations.then(async () => {
        const read = {
          address: contract, abi, functionName: "registeredOwnerAccount", args: [partnerIdHash, owner.toLowerCase() as Address],
        };
        const existing = await client.readContract(read);
        if (existing === accountIdHash) return;
        if (existing !== zeroHash) throw new Error("Owner is already registered to a different demo account");
        await confirm(await issuerWallet.writeContract({ ...read, functionName: "registerOwner", args: [...read.args, accountIdHash] }));
        if (await client.readContract(read) !== accountIdHash) throw new Error("Owner registration was not recorded");
      });
      registrations = done.catch(() => undefined);
      return done;
    },

    async settle(approval) {
      const call = settleCall(approval);
      // Reverts here, before anything is sent, if the contract would refuse it.
      await client.simulateContract({ ...call, account: coordinator });
      const { transactionHash, blockNumber } = await confirm(await coordinatorWallet.writeContract(call));
      return { txHash: transactionHash, blockNumber };
    },

    async replay(approval) {
      const call = settleCall(approval);
      // A fixed gas limit skips estimation, so the refused transaction is really mined.
      const txHash = await coordinatorWallet.writeContract({ ...call, gas: 500_000n });
      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 30_000 });
      if (receipt.status === "success") return { txHash, error: null };
      // Receipts carry no revert data, so repeat the call to read the contract's error.
      try {
        await client.simulateContract({ ...call, account: coordinator });
      } catch (error) {
        const revert = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
        if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) {
          return { txHash, error: revert.data.errorName };
        }
        throw error;
      }
      throw new Error(`Replay ${txHash} reverted, but the contract error could not be read`);
    },
  };
}
