import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "@mobile-web3/shared";
import { Ajv2020 } from "ajv/dist/2020.js";
import { hashTypedData, keccak256, recoverTypedDataAddress, stringToBytes, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import * as p from "../index.js";

// JSON fixtures; every fixture is checked against a schema before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = any;

const root = fileURLToPath(new URL("../../../../examples/use-cases/", import.meta.url));
const specRoot = fileURLToPath(new URL("../../../../docs/spec/v1/schemas/", import.meta.url));
const read = (path: string): Data => JSON.parse(readFileSync(path, "utf8"));
const ids = [
  "account-closure", "compensation-agreement", "agent-content-purchase", "group-order",
  "cancelled-seat-transfer", "split-bill", "event-participation-reward", "agent-handover",
];
const v1Ids = ["account-closure", "group-order", "cancelled-seat-transfer", "split-bill", "agent-handover"];
const NOW = 1_800_000_120;
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false });
const proposedSchema = ajv.compile(read(join(root, "proposed.schema.json")));
const hash = (value: unknown): Hex => keccak256(stringToBytes(canonicalJson(value)));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function subvalidator(file: string, part: "message" | "domain" | "signature") {
  const schema = read(join(specRoot, file + ".schema.json"));
  return ajv.compile({ ...schema.properties[part], $defs: schema.$defs });
}
const schemaNames: Record<string, string> = {
  OwnerApproval: "owner-approval",
  DelegationMandate: "delegation-mandate",
  Revocation: "revocation",
};
const validators = Object.fromEntries(Object.entries(schemaNames).map(([type, file]) => [type, {
  message: subvalidator(file, "message"),
  domain: subvalidator(file, "domain"),
}]));

// New keys exist only in memory for this test run. No key is stored in the examples.
function signedCopies(files: Data[]): { files: Data[]; accounts: Map<string, ReturnType<typeof privateKeyToAccount>>; privateKeys: Map<string, Hex> } {
  const mapping = new Map<string, string>();
  const accounts = new Map<string, ReturnType<typeof privateKeyToAccount>>();
  const privateKeys = new Map<string, Hex>();
  const replace = (value: Data): Data => {
    if (typeof value === "string") {
      if (/^0x0{36}[acde]00[0-9]$/.test(value)) {
        if (!mapping.has(value)) {
          const key = generatePrivateKey();
          const account = privateKeyToAccount(key);
          const address = account.address.toLowerCase();
          mapping.set(value, address);
          accounts.set(address, account);
          privateKeys.set(address, key);
        }
        return mapping.get(value);
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(replace);
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
    return value;
  };
  return { files: files.map(f => replace(copy(f))), accounts, privateKeys };
}

function rehashV1(entry: Data): void {
  if (!entry.quote) return;
  delete entry.quote.quoteHash;
  entry.quote.quoteHash = p.hashQuote(entry.quote);
  entry.conversionRequest.quoteHash = entry.quote.quoteHash;
  entry.typedData.message.quoteHash = entry.quote.quoteHash;
}
function rehashProposed(file: Data): void {
  for (const q of file.quotes) {
    delete q.quoteHash;
    q.quoteHash = hash(q);
    for (const a of file.approvals.filter((x: Data) => x.quoteId === q.quoteId)) {
      a.typedData.message.quoteHash = q.quoteHash;
      if (q.terms.partners) a.typedData.message.partnersHash = hash(q.terms.partners);
    }
  }
}
function withoutEip712Domain(td: Data): Data {
  const { EIP712Domain: _domain, ...types } = td.types;
  return { ...td, types };
}

describe("use-case examples", () => {
  it("contains exactly the eight documented use cases", () => {
    const dirs = readdirSync(root).filter(n => statSync(join(root, n)).isDirectory()).sort();
    expect(dirs).toEqual([...ids].sort());
    expect(ids.filter(id => existsSync(join(root, id, "v1.json")))).toEqual(v1Ids);
    for (const id of ids) {
      expect(existsSync(join(root, id, "README.md"))).toBe(true);
      expect(existsSync(join(root, id, "README.ko.md"))).toBe(true);
    }
  });

  for (const id of ids) describe(id, () => {
    const v1Path = join(root, id, "v1.json");
    const v1: Data = existsSync(v1Path) ? read(v1Path) : undefined;
    const proposed = read(join(root, id, "proposed.json"));

    if (v1) it("validates v1 quotes and approvals against the public v1 schemas", () => {
      expect(v1.status).toBe("v1");
      expect(v1.useCase).toBe(id);
      expect(v1.messages.length).toBeGreaterThan(0);
      for (const e of v1.messages) {
        const td = e.typedData;
        const v = validators[td.primaryType]!;
        expect(v.message(td.message), JSON.stringify(v.message.errors)).toBe(true);
        expect(v.domain(td.domain), JSON.stringify(v.domain.errors)).toBe(true);
        expect(td.types[td.primaryType]).toEqual(p.EIP712_TYPES[td.primaryType as keyof typeof p.EIP712_TYPES]);
        expect(td.domain).toEqual(p.buildApp2AppDomain({
          chainId: td.domain.chainId, verifyingContract: td.domain.verifyingContract, partnerId: e.partnerId,
        }));
        if (td.primaryType === "OwnerApproval") {
          const q = e.quote, m = td.message, r = e.conversionRequest;
          expect(p.validateQuote(q)).toEqual({ valid: true });
          expect(q.quoteHash).toBe(p.hashQuote(q));
          expect(q.expiresAt - q.issuedAt).toBeLessThanOrEqual(3600);
          expect(BigInt(q.amountOut)).toBeLessThanOrEqual(BigInt(q.amountIn) * BigInt(q.rateNumerator) / BigInt(q.rateDenominator));
          expect(m).toMatchObject({
            conversionId: r.conversionId, quoteHash: q.quoteHash, partnerIdHash: p.partnerIdHash(q.partnerId),
            agentIdHash: p.agentIdHash(r.agentId), direction: p.DIRECTION_CODE[q.direction as "outbound" | "inbound"],
            amountIn: q.amountIn, amountOut: q.amountOut, recipient: r.recipient,
          });
          expect(r).toMatchObject({
            partnerId: q.partnerId, quoteId: q.quoteId, quoteHash: q.quoteHash, direction: q.direction,
            userId: q.userId, amountIn: q.amountIn, amountOut: q.amountOut,
          });
          expect(m.deadline).toBeLessThanOrEqual(q.expiresAt);
        } else if (td.primaryType === "DelegationMandate") {
          expect(td.message.partnerIdHash).toBe(p.partnerIdHash(e.partnerId));
        }
      }
    });

    if (v1) it("signs v1 samples in memory and rejects tampering, expiry and another partner", async () => {
      const s = signedCopies([v1]);
      for (const e of s.files[0].messages) {
        rehashV1(e);
        const td = e.typedData;
        const key = s.privateKeys.get(td.message.owner)!;
        const params = { privateKey: key, domain: td.domain, message: td.message };
        const options = {
          chainId: td.domain.chainId, verifyingContract: td.domain.verifyingContract,
          partnerId: e.partnerId, nowSec: NOW,
        };
        if (td.primaryType === "OwnerApproval") {
          const signed = await p.signOwnerApproval(params);
          expect(p.validateQuote(e.quote)).toEqual({ valid: true });
          expect(p.validateOwnerApproval(signed)).toEqual({ valid: true });
          expect(p.validateConversionRequest({ ...e.conversionRequest, approval: signed })).toEqual({ valid: true });
          expect(await p.verifyOwnerApproval(signed, options)).toEqual({ valid: true });
          const tampered = copy(signed);
          tampered.message.amountIn = String(BigInt(tampered.message.amountIn) + 1n);
          expect((await p.verifyOwnerApproval(tampered, options)).valid).toBe(false);
          expect(await p.verifyOwnerApproval(signed, { ...options, nowSec: td.message.deadline + 1 }))
            .toMatchObject({ valid: false, code: "MW3_APPROVAL_EXPIRED" });
          expect(await p.verifyOwnerApproval(signed, { ...options, partnerId: "another-demo-app" }))
            .toMatchObject({ valid: false, code: "MW3_DOMAIN_MISMATCH" });
          expect(p.validateQuote({ ...e.quote, contentId: "unsupported" }).valid).toBe(false);
        } else if (td.primaryType === "DelegationMandate") {
          const signed = await p.signDelegationMandate(params);
          expect(p.validateDelegationMandate(signed)).toEqual({ valid: true });
          expect(await p.verifyDelegationMandate(signed, options)).toEqual({ valid: true });
        } else {
          const signed = await p.signRevocation(params);
          expect(p.validateRevocation(signed)).toEqual({ valid: true });
          expect(await p.verifyRevocation(signed, options)).toEqual({ valid: true });
        }
      }
    });

    it("validates proposed samples and keeps them separate from v1", async () => {
      expect(proposed.status).toBe("proposed");
      expect(proposed.useCase).toBe(id);
      expect(proposedSchema(proposed), JSON.stringify(proposedSchema.errors)).toBe(true);
      const nonces = new Set<string>();
      for (const a of proposed.approvals) {
        const q = proposed.quotes.find((x: Data) => x.quoteId === a.quoteId);
        expect(q).toBeDefined();
        const td = a.typedData, m = td.message;
        const { quoteHash, ...body } = q;
        expect(quoteHash).toBe(hash(body));
        expect(m.quoteHash).toBe(quoteHash);
        expect(q.partnerId).toBe(a.partnerId);
        expect(td.domain.salt).toBe(p.partnerIdHash(a.partnerId));
        expect(m.partnerIdHash).toBe(td.domain.salt);
        expect(td.primaryType).toBe(q.messageType);
        for (const [k, value] of Object.entries(q.terms)) {
          if (k === "partners") expect(m.partnersHash).toBe(hash(value));
          else expect(m[k]).toEqual(value);
        }
        expect(m.deadline).toBeLessThanOrEqual(q.expiresAt);
        expect(nonces.has(m.nonce)).toBe(false);
        nonces.add(m.nonce);
        expect(p.validateQuote(q).valid).toBe(false);
        expect(() => hashTypedData(withoutEip712Domain(td))).not.toThrow();
      }
      const extra = copy(proposed);
      extra.approvals[0].typedData.message.unexpected = "field";
      expect(proposedSchema(extra)).toBe(false);
      const unmarked = copy(proposed);
      unmarked.status = "v1";
      expect(proposedSchema(unmarked)).toBe(false);
    });

    it("binds proposed terms in ephemeral signatures", async () => {
      const s = signedCopies([proposed]);
      const file = s.files[0];
      rehashProposed(file);
      for (const a of file.approvals) {
        const td = withoutEip712Domain(a.typedData);
        const signature = await s.accounts.get(td.message.signer)!.signTypedData(td);
        expect((await recoverTypedDataAddress({ ...td, signature })).toLowerCase()).toBe(td.message.signer);
        const changed = copy(td);
        changed.message.deadline += 1;
        expect((await recoverTypedDataAddress({ ...changed, signature })).toLowerCase()).not.toBe(td.message.signer);
      }
    });
  });

  it("encodes the scenario-specific conditions", () => {
    const get = (id: string) => read(join(root, id, "proposed.json"));
    const closure = get("account-closure");
    expect(closure.quotes.map((q: Data) => q.terms.disposition)).toEqual(["refund", "transfer", "donate"]);

    for (const id of ["compensation-agreement", "cancelled-seat-transfer"]) {
      const d = get(id);
      expect(d.quotes).toHaveLength(1);
      expect(new Set(d.approvals.map((a: Data) => a.typedData.message.signer)).size).toBe(2);
      expect(new Set(d.approvals.map((a: Data) => a.typedData.message.quoteHash)).size).toBe(1);
    }

    const group = get("group-order");
    const unique = new Set(group.approvals.map((a: Data) => a.typedData.message.signer));
    expect(unique.size).toBeLessThan(Number(group.quotes[0].terms.minimumParticipants));
    for (const q of group.quotes) {
      expect(q.terms.orderId).toBe(group.quotes[0].terms.orderId);
      expect(q.terms.onFailure).toBe("cancel_without_charge");
    }

    const seat = get("cancelled-seat-transfer").quotes[0].terms;
    expect(BigInt(seat.amount)).toBeLessThanOrEqual(BigInt(seat.facePrice));

    const split = get("split-bill");
    expect(split.quotes[0].terms.receiptHash).toBe(hash(split.referenceReceipt));
    expect(split.referenceReceipt.items.reduce((n: bigint, i: Data) => n + BigInt(i.amount), 0n))
      .toBe(BigInt(split.referenceReceipt.total));

    const handover = read(join(root, "agent-handover", "v1.json")).messages as Data[];
    const revocations = handover.filter(e => e.typedData.primaryType === "Revocation");
    expect(revocations).toHaveLength(4);
    const terms = get("agent-handover").quotes[0].terms;
    for (const partner of terms.partners) {
      const targets = revocations.filter(e => e.partnerId === partner.partnerId).map(e => e.typedData.message.targetId);
      expect(targets.sort()).toEqual([partner.revokeMandateId, ...partner.revokeApprovalIds].sort());
    }
  });

  it("links to existing local documentation and samples", () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
      const path = join(dir, n);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
    for (const file of walk(root).filter(f => f.endsWith(".md"))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1]!;
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        const path = target.split("#")[0]!;
        expect(existsSync(resolve(dirname(file), path)), file + " -> " + target).toBe(true);
      }
    }
  });
});
