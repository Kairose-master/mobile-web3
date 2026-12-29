import type { ContextItem, DataSensitivity } from "@mobile-web3/shared";

export const DEFAULT_MODEL_SAFE_SENSITIVITIES: readonly DataSensitivity[] = Object.freeze(["public", "internal"]);
export const NEVER_DEFAULT_SENSITIVITIES: readonly DataSensitivity[] = Object.freeze(["secret", "health", "payment", "credentials"]);

export interface RedactedContextItem {
  id: string;
  source: string;
  sensitivity: DataSensitivity;
  content: string;
  redacted: true;
}

export interface IfcAuditEntry {
  itemId: string;
  source: string;
  sensitivity: DataSensitivity;
  decision: "allowed" | "redacted";
  reason: string;
}

export interface IfcFilterResult {
  allowedItems: ContextItem[];
  redactedItems: RedactedContextItem[];
  auditLog: IfcAuditEntry[];
}

/**
 * Deterministically partitions context items before they reach any LLM prompt.
 * Items with a sensitivity not in the allow-list are replaced with a redaction stub
 * (content is never copied). Output order matches input order.
 */
export function filterContextForModel(
  items: ContextItem[],
  allowedSensitivities: DataSensitivity[] = [...DEFAULT_MODEL_SAFE_SENSITIVITIES],
): IfcFilterResult {
  const allowed = new Set<DataSensitivity>(allowedSensitivities);
  const allowedItems: ContextItem[] = [];
  const redactedItems: RedactedContextItem[] = [];
  const auditLog: IfcAuditEntry[] = [];
  for (const item of items) {
    if (allowed.has(item.sensitivity)) {
      allowedItems.push({ ...item, metadata: item.metadata ? { ...item.metadata } : undefined });
      auditLog.push({ itemId: item.id, source: item.source, sensitivity: item.sensitivity, decision: "allowed", reason: "sensitivity permitted" });
    } else {
      redactedItems.push({
        id: item.id,
        source: item.source,
        sensitivity: item.sensitivity,
        content: `[REDACTED:${item.sensitivity}]`,
        redacted: true,
      });
      auditLog.push({ itemId: item.id, source: item.source, sensitivity: item.sensitivity, decision: "redacted", reason: `sensitivity '${item.sensitivity}' not permitted for model context` });
    }
  }
  return { allowedItems, redactedItems, auditLog };
}
