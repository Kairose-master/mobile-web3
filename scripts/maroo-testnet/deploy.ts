/**
 * Deploys OkrwConversionPool to Maroo testnet, funds it and gives the coordinator gas.
 * Run `pnpm build` first. Rerunning finishes the missing steps and never deploys twice, unless --new is set.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  concatHex, encodeAbiParameters, encodeFunctionData, getAddress, getContractAddress, parseEther,
  type Address, type Hex,
} from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { MAROO_TESTNET, OKRW_CONVERSION_POOL_ABI } from "../../packages/web3-settlement/dist/index.js";
import {
  addressOf, assertOwnerRegistry, connect, deploymentFile, errorText, explorerAddress, explorerTx, loadEnv, log, okrw, readDeployment, REPO_ROOT, signerOf,
  type Chain, type Deployment, type RecordedTx, type TxRequest,
} from "./chain.js";

const USAGE = `Usage: pnpm maroo:deploy [options]
  --dry-run                 Check the chain and estimate costs. Sends nothing and needs no private key
  --verify                  Verify the source on the explorer after deployment, or for an existing one
  --new                     Deploy again even if a deployment is recorded
  --fund <tOKRW>            Pool liquidity (default 20)
  --coordinator-gas <tOKRW> Gas money for the coordinator (default 40; a settlement costs about 2)
  --max-per-tx <tOKRW>      Pool limit per conversion (default 100)`;

const CONTRACTS_DIR = join(REPO_ROOT, "contracts");
const CONTRACT = "src/OkrwConversionPool.sol:OkrwConversionPool";

function runForge(args: string[]): Promise<void> {
  const installed = join(homedir(), ".foundry/bin/forge");
  const onPath = (process.env.PATH ?? "").split(":").some((dir) => dir && existsSync(join(dir, "forge")));
  return new Promise((resolve, reject) => {
    // Forge gets no MAROO_* variables, so it never sees a private key. Its output goes to stderr.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("MAROO_")));
    const child = spawn(onPath ? "forge" : installed, args, { cwd: CONTRACTS_DIR, env, stdio: ["ignore", 2, 2] });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`forge ${args[0]} exited with code ${code}`))));
  });
}

/**
 * Lets `forge create --unlocked` deploy without giving it the private key: a loopback JSON-RPC proxy that
 * signs one transaction, only if it is exactly this deployment, and forwards everything else to Maroo.
 */
async function withDeploySigner<T>(
  chain: Chain, account: PrivateKeyAccount, initCode: Hex,
  onHash: (hash: Hex, nonce: number) => void, run: (rpcUrl: string) => Promise<T>,
): Promise<T> {
  let used = false;
  const read = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
  };
  const sign = async (tx: Record<string, string | undefined>): Promise<Hex> => {
    const data = tx.data ?? tx.input;
    const expected =
      !used && !tx.to && BigInt(tx.value ?? 0) === 0n &&
      tx.from?.toLowerCase() === account.address.toLowerCase() && data?.toLowerCase() === initCode.toLowerCase();
    if (!expected) throw new Error("This signer only signs the expected deployment, once");
    used = true;
    return (await chain.send(account, { data: initCode }, onHash)).receipt.transactionHash;
  };
  const server = createServer(async (req, res) => {
    const reply = (body: string) => res.writeHead(200, { "content-type": "application/json" }).end(body);
    let id: unknown = null;
    try {
      const body = await read(req);
      const call = JSON.parse(body) as { id?: unknown; method?: string; params?: Record<string, string>[] };
      id = call.id ?? null;
      if (call.method === "eth_sendTransaction") {
        reply(JSON.stringify({ jsonrpc: "2.0", id, result: await sign(call.params?.[0] ?? {}) }));
        return;
      }
      const upstream = await fetch(chain.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body });
      reply(await upstream.text());
    } catch (error) {
      reply(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: errorText(error) } }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function parseOptions() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      "dry-run": { type: "boolean", default: false },
      verify: { type: "boolean", default: false },
      new: { type: "boolean", default: false },
      fund: { type: "string", default: "20" },
      "coordinator-gas": { type: "string", default: "40" },
      "max-per-tx": { type: "string", default: "100" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const amount = (name: "fund" | "coordinator-gas" | "max-per-tx") => {
    if (!/^\d+(\.\d{1,18})?$/.test(values[name])) throw new Error(`--${name} must be an amount in tOKRW`);
    const wei = parseEther(values[name]);
    if (wei === 0n) throw new Error(`--${name} must be positive`);
    return wei;
  };
  return {
    dryRun: values["dry-run"], verify: values.verify, fresh: values.new, help: values.help,
    fund: amount("fund"), coordinatorGas: amount("coordinator-gas"), maxPerTx: amount("max-per-tx"),
  };
}

const encodeArgs = (issuer: Address, coordinator: Address, maxPerTx: bigint): Hex =>
  encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [issuer, coordinator, maxPerTx]);

async function main(): Promise<void> {
  const options = parseOptions();
  if (options.help) return void console.log(USAGE);

  const env = loadEnv();
  const chain = await connect(env);
  const file = deploymentFile(env);
  let record = options.fresh ? undefined : readDeployment(env);
  const issuer = addressOf(env, "deployer");
  const coordinator = addressOf(env, "coordinator");
  if (record && (record.issuer !== issuer || record.coordinator !== coordinator)) {
    throw new Error(`${file} was made with other accounts. Use --new to deploy again`);
  }
  const save = (next: Deployment) => {
    record = next;
    // Written through a rename, so an interrupted run cannot leave half a file.
    writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };

  await runForge(["build"]);
  const artifact = JSON.parse(readFileSync(join(CONTRACTS_DIR, "out/OkrwConversionPool.sol/OkrwConversionPool.json"), "utf8")) as {
    bytecode: { object: Hex };
  };
  const initCode = concatHex([artifact.bytecode.object, encodeArgs(issuer, coordinator, options.maxPerTx)]);

  if (options.dryRun) {
    const [gas, fees, balance] = await Promise.all([
      chain.client.estimateGas({ account: issuer, data: initCode }),
      chain.client.estimateFeesPerGas(),
      chain.client.getBalance({ address: issuer }),
    ]);
    const deployMax = ((gas * 125n) / 100n) * fees.maxFeePerGas;
    // 200,000 gas covers the two small transactions.
    const required = deployMax + options.fund + options.coordinatorGas + 200_000n * fees.maxFeePerGas;
    console.log(JSON.stringify({
      dryRun: true, chainId: MAROO_TESTNET.chainId, deployer: issuer, coordinator,
      deployGasEstimate: gas.toString(), deployCostAtMost: okrw(deployMax),
      requiredBalance: okrw(required), deployerBalance: okrw(balance), enough: balance >= required,
      ...(record && { existingDeployment: record.contract }),
      faucet: MAROO_TESTNET.faucetUrl,
    }, null, 2));
    return;
  }

  /** Block of a recorded transaction, or undefined if it never reached the chain and must be sent. */
  async function confirmed(tx: RecordedTx | undefined): Promise<string | undefined> {
    if (!tx || tx.block) return tx?.block;
    const known = await chain.client.getTransaction({ hash: tx.hash }).catch((error: Error) => {
      if (error.name === "TransactionNotFoundError") return undefined;
      throw error;
    });
    if (!known) return undefined;
    const receipt = await chain.waitForReceipt(tx.hash);
    if (receipt.status !== "success") throw new Error(`${tx.hash} reverted`);
    return receipt.blockNumber.toString();
  }

  let deployBlock = await confirmed(record?.deploy);
  if (!record || !deployBlock) {
    const { account } = signerOf(env, "deployer");
    const base = { chainId: MAROO_TESTNET.chainId, issuer, coordinator, maxPerTxWei: options.maxPerTx.toString() };
    log(`Deploying OkrwConversionPool from ${issuer}`);
    await withDeploySigner(
      chain, account, initCode,
      (hash, nonce) => save({ ...base, contract: getContractAddress({ from: issuer, nonce: BigInt(nonce) }), deploy: { hash } }),
      (rpcUrl) =>
        runForge([
          "create", CONTRACT, "--rpc-url", rpcUrl, "--unlocked", "--from", issuer, "--broadcast",
          "--constructor-args", issuer, coordinator, options.maxPerTx.toString(),
        ]),
    );
    deployBlock = await confirmed(record?.deploy);
    if (!record || !deployBlock) throw new Error("forge finished without a confirmed deployment");
  }
  if (!record.deploy.block) save({ ...record, deploy: { ...record.deploy, block: deployBlock } });
  const code = await chain.client.getCode({ address: record.contract });
  if (!code || code === "0x") throw new Error(`No contract code at ${record.contract}. Use --new if the testnet was reset`);
  await assertOwnerRegistry(chain, record.contract);
  log(`Pool: ${explorerAddress(record.contract)}`);

  async function payment(step: "fund" | "coordinatorGas", amount: bigint, tx: TxRequest): Promise<void> {
    let block = await confirmed(record![step]);
    if (!block) {
      log(`${step}: sending ${okrw(amount)}`);
      const { receipt } = await chain.send(signerOf(env, "deployer").account, { ...tx, value: amount }, (hash) =>
        save({ ...record!, [step]: { hash, amountWei: amount.toString() } }),
      );
      if (receipt.status !== "success") throw new Error(`${step} transaction ${receipt.transactionHash} reverted`);
      block = receipt.blockNumber.toString();
    }
    save({ ...record!, [step]: { ...record![step]!, block } });
  }
  const pool = getAddress(record.contract);
  await payment("fund", options.fund, { to: pool, data: encodeFunctionData({ abi: OKRW_CONVERSION_POOL_ABI, functionName: "fund" }) });
  await payment("coordinatorGas", options.coordinatorGas, { to: coordinator });

  const summary = () => ({
    ...record,
    deploymentFile: file,
    links: {
      contract: explorerAddress(pool), deploy: explorerTx(record!.deploy.hash),
      fund: explorerTx(record!.fund!.hash), coordinatorGas: explorerTx(record!.coordinatorGas!.hash),
    },
  });
  if (options.verify) {
    try {
      await runForge([
        "verify-contract", pool, CONTRACT, "--chain", String(MAROO_TESTNET.chainId), "--rpc-url", chain.rpcUrl,
        "--verifier", "blockscout", "--verifier-url", MAROO_TESTNET.explorerVerifierUrl,
        "--constructor-args", encodeArgs(issuer, coordinator, BigInt(record.maxPerTxWei)), "--watch",
      ]);
    } catch (error) {
      console.log(JSON.stringify(summary(), null, 2));
      throw new Error(`The pool is deployed, but verification failed (${errorText(error)}). Retry with: pnpm maroo:deploy --verify`);
    }
    save({ ...record, sourceVerified: true });
  }
  console.log(JSON.stringify(summary(), null, 2));
}

main().catch((error) => {
  console.error(`Deploy failed: ${errorText(error)}`);
  process.exitCode = 1;
});
