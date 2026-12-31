/** Shared by the Maroo testnet scripts: configuration, transactions and pool calls. Never logs private keys. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  defineChain,
  encodeFunctionData,
  formatEther,
  getAddress,
  http,
  isAddress,
  keccak256,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { OwnerApprovalEnvelope } from "../../packages/protocol/dist/index.js";
import {
  MAROO_TESTNET,
  MAROO_TESTNET_ENV,
  OKRW_CONVERSION_POOL_ABI as POOL_ABI,
} from "../../packages/web3-settlement/dist/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const RECEIPT_TIMEOUT_MS = 120_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const REPO_ROOT = join(HERE, "../..");
export const log = (message: string): void => console.error(message);
export const okrw = (wei: bigint): string => `${formatEther(wei)} tOKRW`;
export const explorerTx = (hash: Hex): string => `${MAROO_TESTNET.explorerUrl}/tx/${hash}`;
export const explorerAddress = (address: Address): string => `${MAROO_TESTNET.explorerUrl}/address/${address}`;
export const errorText = (error: unknown): string =>
  error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);

// --- Configuration ----------------------------------------------------------

export type Role = "deployer" | "owner" | "coordinator";
export type Env = Record<string, string | undefined>;

/** Reads ~/.mobile-web3/maroo-testnet.env (or MAROO_ENV_FILE). Variables already in the process win. */
export function loadEnv(): Env {
  const file = process.env.MAROO_ENV_FILE ?? join(homedir(), ".mobile-web3/maroo-testnet.env");
  if (!existsSync(file)) {
    if (process.env.MAROO_ENV_FILE) throw new Error(`MAROO_ENV_FILE does not exist: ${file}`);
    return { ...process.env };
  }
  const stat = statSync(file);
  if (stat.isFile() && (stat.mode & 0o077) !== 0) throw new Error(`${file} is readable by other users. Run: chmod 600 ${file}`);
  return { ...parseEnv(readFileSync(file, "utf8")), ...process.env };
}

function parseAddress(value: string | undefined, name: string): Address {
  if (!value || !isAddress(value, { strict: false })) throw new Error(`${name} must be set to an address`);
  return getAddress(value);
}

/** The public address only, so checks can run without a key. */
export const addressOf = (env: Env, role: Role): Address =>
  parseAddress(env[MAROO_TESTNET_ENV[role].address]?.trim(), MAROO_TESTNET_ENV[role].address);

const privateKeyOf = (env: Env, role: Role): Hex => {
  const name = MAROO_TESTNET_ENV[role].privateKey;
  const raw = env[name]?.trim() ?? "";
  // The value itself must never appear in an error.
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`${name} must be set to a 32-byte hex key`);
  return (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
};

export function signerOf(env: Env, role: Role): { account: PrivateKeyAccount; privateKey: Hex } {
  const privateKey = privateKeyOf(env, role);
  let account: PrivateKeyAccount;
  try {
    account = privateKeyToAccount(privateKey);
  } catch {
    throw new Error(`${MAROO_TESTNET_ENV[role].privateKey} is not a valid private key`);
  }
  if (account.address !== addressOf(env, role)) {
    throw new Error(`${MAROO_TESTNET_ENV[role].address} does not match its private key`);
  }
  return { account, privateKey };
}

// --- Deployment record ------------------------------------------------------

/** `block` is a decimal string, absent until the transaction is confirmed. */
export interface RecordedTx {
  hash: Hex;
  block?: string;
}

export interface Deployment {
  chainId: number;
  contract: Address;
  issuer: Address;
  coordinator: Address;
  maxPerTxWei: string;
  deploy: RecordedTx;
  fund?: RecordedTx & { amountWei: string };
  coordinatorGas?: RecordedTx & { amountWei: string };
  sourceVerified?: boolean;
}

export const deploymentFile = (env: Env): string => resolve(env.MAROO_DEPLOYMENT_FILE ?? join(HERE, ".deployment.json"));

export function readDeployment(env: Env): Deployment | undefined {
  const file = deploymentFile(env);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Deployment) : undefined;
}

export function poolAddress(env: Env): Address {
  const name = MAROO_TESTNET_ENV.conversionPoolAddress;
  const address = env[name]?.trim() || readDeployment(env)?.contract;
  if (!address) throw new Error(`No pool. Run "pnpm maroo:deploy" or set ${name}`);
  return parseAddress(address, name);
}

// --- Chain ------------------------------------------------------------------

export interface TxRequest {
  to?: Address;
  data?: Hex;
  value?: bigint;
  /** Skips estimation. Needed to get a transaction mined that is known to revert. */
  gas?: bigint;
}

export interface SentTx {
  receipt: TransactionReceipt;
  gasLimit: bigint;
}

export interface Settlement {
  conversionId: Hex;
  txHash: Hex;
  blockNumber: bigint;
  gasLimit: bigint;
}

export type Chain = Awaited<ReturnType<typeof connect>>;

export async function connect(env: Env) {
  const rpcUrl = env[MAROO_TESTNET_ENV.rpcUrl]?.trim() || MAROO_TESTNET.rpcUrl;
  const configured = env[MAROO_TESTNET_ENV.chainId]?.trim();
  if (configured && Number(configured) !== MAROO_TESTNET.chainId) {
    throw new Error(`${MAROO_TESTNET_ENV.chainId} is ${configured}, expected ${MAROO_TESTNET.chainId}`);
  }
  const { name, chainId: id, nativeCurrency } = MAROO_TESTNET;
  const client = createPublicClient({
    chain: defineChain({ id, name, nativeCurrency, rpcUrls: { default: { http: [rpcUrl] } }, testnet: true }),
    transport: http(rpcUrl),
    pollingInterval: 500,
    cacheTime: 0,
  });
  const actual = await client.getChainId();
  if (actual !== id) throw new Error(`The RPC serves chain ${actual}, expected Maroo testnet ${id}`);

  const waitForReceipt = (hash: Hex) => client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });

  /**
   * Maroo charges at least half of the gas limit, so the margin over the estimate stays at 25%.
   * `onHash` runs before broadcasting. An error before that call means nothing was sent; an error
   * after it means the outcome is unknown.
   */
  async function send(account: PrivateKeyAccount, tx: TxRequest, onHash?: (hash: Hex, nonce: number) => void): Promise<SentTx> {
    const { gas, ...call } = tx;
    const gasLimit = gas ?? ((await client.estimateGas({ account: account.address, ...call })) * 125n) / 100n;
    const [{ maxFeePerGas, maxPriorityFeePerGas }, nonce, balance] = await Promise.all([
      client.estimateFeesPerGas(),
      client.getTransactionCount({ address: account.address, blockTag: "pending" }),
      client.getBalance({ address: account.address }),
    ]);
    const needed = gasLimit * maxFeePerGas + (tx.value ?? 0n);
    if (balance < needed) throw new Error(`${account.address} has ${okrw(balance)} but needs up to ${okrw(needed)}`);
    const serialized = await account.signTransaction({
      type: "eip1559", chainId: id, nonce, gas: gasLimit, maxFeePerGas, maxPriorityFeePerGas, ...call,
    });
    const hash = keccak256(serialized);
    onHash?.(hash, nonce);
    try {
      await client.sendRawTransaction({ serializedTransaction: serialized });
    } catch (error) {
      // A lost response or a retry can report an error although the node has the transaction.
      const known = await client.getTransaction({ hash }).catch(() => undefined);
      if (!known) throw new Error(`Broadcast of ${hash} failed: ${errorText(error)}`, { cause: error });
    }
    return { receipt: await waitForReceipt(hash), gasLimit };
  }

  return { rpcUrl, client, send, waitForReceipt };
}

// --- Pool -------------------------------------------------------------------

export type Pool = Awaited<ReturnType<typeof openPool>>;

// Read the actual binding, not just membership, so an existing owner cannot silently
// be associated with a different demo account.
const registeredAccount = (client: Chain["client"], address: Address, partnerIdHash: Hex, owner: Address) =>
  client.readContract({ address, abi: POOL_ABI, functionName: "registeredOwnerAccount", args: [partnerIdHash, getAddress(owner)] });

export async function assertOwnerRegistry(chain: Chain, address: Address): Promise<void> {
  try {
    await registeredAccount(chain.client, address, zeroHash, zeroAddress);
  } catch (cause) {
    throw new Error(`Cannot read the owner registry at ${address}. For a legacy pool, deploy with pnpm maroo:deploy --new`, { cause });
  }
}

export async function openPool(chain: Chain, address: Address, coordinator: PrivateKeyAccount, getRegistrar: () => PrivateKeyAccount) {
  const { client, send } = chain;
  const contract = { address, abi: POOL_ABI } as const;
  const code = await client.getCode({ address });
  if (!code || code === "0x") throw new Error(`No contract at ${address} on this chain`);
  const onChain = await client.readContract({ ...contract, functionName: "coordinator" });
  if (getAddress(onChain) !== coordinator.address) throw new Error(`The pool's coordinator is ${onChain}, not ${coordinator.address}`);
  await assertOwnerRegistry(chain, address);

  const settleCall = ({ message: m, signature }: OwnerApprovalEnvelope) => {
    // viem rejects mixed-case addresses with a bad checksum. Lowercase encodes the same.
    const lower = (value: Address) => value.toLowerCase() as Address;
    return {
      ...contract,
      functionName: "settleOutboundWithOwnerApproval",
      args: [
        {
          ...m,
          owner: lower(m.owner),
          agent: lower(m.agent),
          recipient: lower(m.recipient),
          amountIn: BigInt(m.amountIn),
          amountOut: BigInt(m.amountOut),
          nonce: BigInt(m.nonce),
          deadline: BigInt(m.deadline),
        },
        signature,
      ],
    } as const;
  };

  const isSettled = async (conversionId: Hex, blockNumber?: bigint): Promise<boolean> =>
    (await client.readContract({ ...contract, functionName: "getOutboundStatus", args: [conversionId], blockNumber }))[0];

  /** The contract's error name for this approval from an eth_call, or null if it would settle. */
  async function refusal(approval: OwnerApprovalEnvelope): Promise<string | null> {
    try {
      await client.simulateContract({ ...settleCall(approval), account: coordinator.address });
      return null;
    } catch (error) {
      const revert = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
      if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return revert.data.errorName;
      throw error;
    }
  }

  /** Waits until a broadcast settlement is mined, or can no longer succeed because its deadline passed. */
  async function resolveUnknown(hash: Hex, { message }: OwnerApprovalEnvelope): Promise<TransactionReceipt> {
    log(`Outcome of ${hash} is unknown. Checking the chain until it is certain.`);
    for (;;) {
      try {
        const block = await client.getBlock();
        const receipt = await client.getTransactionReceipt({ hash }).catch(() => undefined);
        if (receipt) return receipt;
        if (block.timestamp > BigInt(message.deadline) && !(await isSettled(message.conversionId, block.number))) {
          throw new SettlementRefused(`Settlement ${hash} was not mined before the approval expired`);
        }
      } catch (error) {
        if (error instanceof SettlementRefused) throw error;
        log(`RPC error, retrying: ${errorText(error)}`);
      }
      await sleep(2_000);
    }
  }

  async function settleNow(approval: OwnerApprovalEnvelope): Promise<Settlement> {
    const refused = await refusal(approval);
    if (refused) throw new SettlementRefused(`The contract refuses this approval: ${refused}`);
    let hash: Hex | undefined;
    let sent: { receipt: TransactionReceipt; gasLimit?: bigint };
    try {
      sent = await send(coordinator, { to: address, data: encodeFunctionData(settleCall(approval)) }, (h) => (hash = h));
    } catch (error) {
      if (!hash) throw error;
      sent = { receipt: await resolveUnknown(hash, approval) };
    }
    const { transactionHash: txHash, blockNumber, status } = sent.receipt;
    if (status !== "success") throw new SettlementRefused(`Settlement reverted: ${txHash}`);
    const gasLimit = sent.gasLimit ?? (await client.getTransaction({ hash: txHash })).gas;
    return { conversionId: approval.message.conversionId, txHash, blockNumber, gasLimit };
  }

  // Serialize writes so even calls using the same signer never pick the same nonce.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(write: () => Promise<T>): Promise<T> {
    const result = queue.then(write);
    queue = result.catch(() => undefined);
    return result;
  }

  return {
    address,
    isSettled,
    refusal,
    maxPerTx: () => client.readContract({ ...contract, functionName: "maxPerTx" }),
    available: () => client.readContract({ ...contract, functionName: "availablePoolBalance" }),

    registerOwner(partnerIdHash: Hex, owner: Address, accountIdHash: Hex): Promise<void> {
      return enqueue(async () => {
        const read = () => registeredAccount(client, address, partnerIdHash, owner);
        const existing = await read();
        if (existing === accountIdHash) return;
        if (existing !== zeroHash) throw new Error("Owner is already registered to a different demo account");
        const data = encodeFunctionData({ ...contract, functionName: "registerOwner", args: [partnerIdHash, getAddress(owner), accountIdHash] });
        const { receipt } = await send(getRegistrar(), { to: address, data });
        if (receipt.status !== "success") throw new Error(`Owner registration reverted: ${receipt.transactionHash}`);
        if (await read() !== accountIdHash) throw new Error("Owner registration was not recorded");
      });
    },

    /** Rejects only when no tOKRW moved. Resolves an unknown outcome before returning. */
    settle(approval: OwnerApprovalEnvelope): Promise<Settlement> {
      return enqueue(() => settleNow(approval));
    },

    /** Sends an approval that the contract must refuse, with a fixed gas limit so that it is mined. */
    async replay(approval: OwnerApprovalEnvelope, gas: bigint): Promise<{ receipt: TransactionReceipt; error: string | null }> {
      return enqueue(async () => {
        const { receipt } = await send(coordinator, { to: address, data: encodeFunctionData(settleCall(approval)), gas });
        // Receipts carry no revert data, so the error name comes from repeating the call.
        return { receipt, error: await refusal(approval) };
      });
    },
  };
}

export class SettlementRefused extends Error {}
