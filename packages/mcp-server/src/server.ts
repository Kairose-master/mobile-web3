import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ConversionCoordinator, PartnerValueApp } from "@mobile-web3/app2app";
import { validateOwnerApproval, type OwnerApprovalEnvelope } from "@mobile-web3/protocol";
import { z } from "zod";

export interface MobileWeb3McpServerDeps {
  coordinator: ConversionCoordinator;
  apps: PartnerValueApp[];
  now?: () => number;
  name?: string;
  version?: string;
}

export const MCP_TOOL_NAMES = ["list_apps", "get_balance", "get_outbound_quote", "get_inbound_quote", "request_outbound_conversion", "request_inbound_conversion", "reconcile_conversion"] as const;
export const APPS_RESOURCE_URI = "mobile-web3://apps";

/** App2App protocol version. Unrelated to the MCP protocol version negotiated during initialize. */
export const APP2APP_PROTOCOL_VERSION = "1.0";
export const APP2APP_SPEC_URL = "https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md";
export const MCP_SERVER_DESCRIPTION =
  `Owner-approved App2App conversions (local prototype). References Mobile-Web3 App2App Protocol protocolVersion ${APP2APP_PROTOCOL_VERSION}: ${APP2APP_SPEC_URL}. ` +
  "Requires v1 EIP-712 OwnerApproval signed externally; the coordinator pins the owner's address.";

const ADDR = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const UINT = z.string().regex(/^[0-9]+$/, "decimal integer string");
const APPROVAL = z.object({
  protocolVersion: z.literal("1.0"), scheme: z.literal("eip712"),
  domain: z.strictObject({ name: z.literal("MobileWeb3App2App"), version: z.literal("1"), chainId: z.number().int().positive(), verifyingContract: ADDR, salt: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }),
  message: z.strictObject({ conversionId: z.string().regex(/^0x[0-9a-fA-F]{64}$/), quoteHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/), partnerIdHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/), owner: ADDR, agent: ADDR, agentIdHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/), direction: z.union([z.literal(0), z.literal(1)]), amountIn: UINT, amountOut: UINT, recipient: ADDR, nonce: UINT, deadline: z.number().int().nonnegative() }),
  // 65 bytes for an EOA; any length for an ERC-1271 or ERC-6492 contract wallet.
  signature: z.string().max(4096).regex(/^0x([0-9a-fA-F]{2})+$/),
}).strict();
const AGENT = z.string().min(1).max(200);

/** JSON-safe (bigint -> string). */
export function toJson(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(toJson(data)) }], structuredContent: toJson({ ok: true, ...(data as object) }) as Record<string, unknown> });
const err = (code: string, message: string, extra: Record<string, unknown> = {}) => {
  const body = toJson({ ok: false, error: code, message, ...extra }) as Record<string, unknown>;
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(body) }], structuredContent: body };
};

function errorCode(e: string): string {
  const m = /(REQUIRE_OWNER_APPROVAL|DENY_[A-Z_]+)/.exec(e);
  return m ? m[1] : e.split(":")[0];
}

export function describeApp(a: PartnerValueApp) {
  const t = a.terms;
  return {
    appId: a.manifest.appId, displayName: a.manifest.displayName, assetSymbol: a.manifest.assetSymbol, fictional: a.manifest.fictional,
    terms: {
      inboundRate: `${t.inboundRateNumerator}/${t.inboundRateDenominator}`, outboundRate: `${t.outboundRateNumerator}/${t.outboundRateDenominator}`,
      inboundBonusBps: t.inboundBonusBps, maxInboundPerTxOkrwMinor: t.maxInboundPerTxOkrwMinor, maxOutboundPerTxOkrwMinor: t.maxOutboundPerTxOkrwMinor, appPoolAddress: t.appPoolAddress,
      note: "Bonus credited on inbound conversion is non-convertible (in-app only).",
    },
  };
}

/** Builds a genuine MCP server exposing App2App conversion tools. Owner approval is always required externally. */
export function createMobileWeb3McpServer(deps: MobileWeb3McpServerDeps): McpServer {
  const { coordinator } = deps;
  const now = deps.now ?? (() => Date.now());
  const server = new McpServer({
    name: deps.name ?? "mobile-web3", version: deps.version ?? "0.1.0",
    description: MCP_SERVER_DESCRIPTION, websiteUrl: APP2APP_SPEC_URL,
  });
  const app = (id: string) => coordinator.getApp(id);

  const screenApproval = (selfApprove: boolean | undefined, approval: unknown) => {
    if (selfApprove === true) return err("self-approval-forbidden", "Agents/servers may not approve their own value transfers; the owner must sign externally.");
    if (approval === undefined) return err("REQUIRE_OWNER_APPROVAL", "Submit a v1 EIP-712 OwnerApproval signed by the owner");
    if (!validateOwnerApproval(approval).valid) return err("MW3_INVALID_SCHEMA", "Expected a v1 EIP-712 OwnerApproval");
    return undefined;
  };

  server.registerResource("apps", APPS_RESOURCE_URI, { title: "Registered partner apps", description: "Fictional partner apps and conversion terms", mimeType: "application/json" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(toJson(deps.apps.map(describeApp))) }] }));

  server.registerTool("list_apps", { description: "List registered (fictional) partner apps, asset symbols and conversion terms/caps." },
    async () => ok({ apps: deps.apps.map(describeApp) }));

  server.registerTool("get_balance", { description: "Get available (convertible), bonus (non-convertible) and held balances.", inputSchema: { userId: z.string().min(1), appId: z.string().min(1) } },
    async ({ userId, appId }) => {
      const a = app(appId); if (!a) return err("APP_NOT_REGISTERED", appId);
      const b = await a.getBalance(userId);
      return ok({ appId, userId, assetSymbol: b.assetSymbol, available: b.available, bonus: b.bonus, held: b.held });
    });

  server.registerTool("get_outbound_quote", { description: "Quote in-app asset -> OKRW. Show the full JSON to the owner for external EIP-712 signing, then submit the signed envelope as approval.", inputSchema: { userId: z.string().min(1), appId: z.string().min(1), amountIn: UINT, recipient: ADDR, callerAgentId: AGENT } },
    async ({ userId, appId, amountIn, recipient, callerAgentId }) => {
      const a = app(appId); if (!a) return err("APP_NOT_REGISTERED", appId);
      try {
        const quote = await a.getQuote({ userId, amountIn: BigInt(amountIn), now: now() });
        return ok({ quote: coordinator.buildConsentPayload(quote, recipient as `0x${string}`).quote, approvalRequest: { callerAgentId, recipient } });
      } catch (e) { return err("QUOTE_FAILED", (e as Error).message); }
    });

  server.registerTool("get_inbound_quote", { description: "Quote OKRW -> in-app asset plus bonus. Show the full JSON to the owner for external EIP-712 signing, then submit the signed envelope as approval.", inputSchema: { userId: z.string().min(1), appId: z.string().min(1), amountInOkrwMinor: UINT, payer: ADDR, callerAgentId: AGENT } },
    async ({ userId, appId, amountInOkrwMinor, payer, callerAgentId }) => {
      const a = app(appId); if (!a) return err("APP_NOT_REGISTERED", appId);
      try {
        const quote = await a.getInboundQuote({ userId, amountInOkrwMinor: BigInt(amountInOkrwMinor), now: now() });
        return ok({ quote: coordinator.buildInboundConsentPayload(quote, payer as `0x${string}`).quote, approvalRequest: { callerAgentId, recipient: quote.appPoolAddress, payer } });
      } catch (e) { return err("QUOTE_FAILED", (e as Error).message); }
    });

  const common = { appId: z.string().min(1), quoteId: z.string().min(1), idempotencyKey: z.string().min(1), callerAgentId: AGENT, approval: APPROVAL.optional(), selfApprove: z.boolean().optional() };

  server.registerTool("request_outbound_conversion", { description: "Execute an outbound conversion with a v1 EIP-712 OwnerApproval signed by the owner.", inputSchema: { ...common, recipient: ADDR } },
    async (i) => {
      const deny = screenApproval(i.selfApprove, i.approval); if (deny) return deny;
      const r = await coordinator.convert({ appId: i.appId, quoteId: i.quoteId, recipient: i.recipient as `0x${string}`, idempotencyKey: i.idempotencyKey, callerAgentId: i.callerAgentId, approvalToken: i.approval as OwnerApprovalEnvelope | undefined, now: now() });
      if (r.ok) return ok({ result: r });
      const code = errorCode(r.error);
      return err(code, r.error, { result: r });
    });

  server.registerTool("request_inbound_conversion", { description: "Execute an inbound conversion with a v1 EIP-712 OwnerApproval signed by the owner.", inputSchema: { ...common, payer: ADDR } },
    async (i) => {
      const deny = screenApproval(i.selfApprove, i.approval); if (deny) return deny;
      const r = await coordinator.convertInbound({ appId: i.appId, quoteId: i.quoteId, payer: i.payer as `0x${string}`, idempotencyKey: i.idempotencyKey, callerAgentId: i.callerAgentId, approvalToken: i.approval as OwnerApprovalEnvelope | undefined, now: now() });
      if (r.ok) return ok({ result: r });
      const code = errorCode(r.error);
      return err(code, r.error, { result: r });
    });

  server.registerTool("reconcile_conversion", { description: "Reconcile a conversion whose settlement/credit outcome was unknown.", inputSchema: { idempotencyKey: z.string().min(1), direction: z.enum(["outbound", "inbound"]) } },
    async ({ idempotencyKey, direction }) => {
      const r = direction === "outbound" ? await coordinator.reconcileOutbound(idempotencyKey, now()) : await coordinator.reconcileInbound(idempotencyKey, now());
      return r.ok ? ok({ result: r }) : err(errorCode(r.error), r.error, { result: r });
    });

  return server;
}
