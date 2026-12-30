import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const mesh = fileURLToPath(new URL("../", import.meta.url));

export async function setupMeshKit(run) {
  await run("Preparing MeshKit Python", "bash", [join(mesh, "setup.sh")]);
  await run("Preparing MeshKit Swift", "bash", [join(mesh, "ios/fetch-meshkit.sh")]);
}

export async function startMeshKit({ start, broken, server, tempDir }) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const rawBase64 = (value) => Buffer.from(value, "base64url").toString("base64");
  const ready = Promise.withResolvers();
  let endpoint;
  const adapter = start("MeshKit adapter", join(mesh, ".venv/bin/python"), [
    join(mesh, "partner_mesh_server.py"), "--port", "0", "--partner-url", server,
    "--caller-public-key", rawBase64(publicKey.export({ format: "jwk" }).x),
    "--nonce-db", join(tempDir, "mesh-nonces.sqlite3"),
  ], {
    env: { MESHKIT_RECEIPT_SEED: "" }, // Always generate an ephemeral receipt key.
    onLine(line) {
      if (line.startsWith("MeshKit adapter: ")) endpoint = line.slice("MeshKit adapter: ".length);
      if (endpoint && line.startsWith("Receipt public key: ")) ready.resolve(line.slice("Receipt public key: ".length));
    },
  });
  void adapter.exited.then(({ reason }) =>
    broken.reject(new Error(`MeshKit adapter stopped (${reason}).\n${adapter.tail.join("\n")}`)));
  const receiptKey = await Promise.race([ready.promise, broken.promise, sleep(60_000, null, { ref: false })]);
  if (!receiptKey) throw new Error("The MeshKit adapter did not become ready within a minute.");
  return {
    MW3_MESHKIT: "1", MW3_MESHKIT_URL: endpoint, MW3_MESHKIT_RECEIPT_KEY: receiptKey,
    MW3_MESHKIT_CALLER_SEED: rawBase64(privateKey.export({ format: "jwk" }).d),
  };
}
