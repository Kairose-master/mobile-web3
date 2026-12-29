import type { AppCapability, AppCapabilityManifest } from "@mobile-web3/shared";

export interface ManifestValidationResult {
  valid: boolean;
  errors: string[];
}

const CATEGORIES = new Set(["read", "navigate", "input", "send", "payment", "delete", "system"]);
const SENSITIVITIES = new Set(["public", "internal", "private", "secret", "health", "payment", "credentials"]);
const APP_ID_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const ACTION_RE = /^[a-zA-Z][a-zA-Z0-9_.:-]*$/;

export function validateManifest(manifest: AppCapabilityManifest): ManifestValidationResult {
  const errors: string[] = [];
  const m = manifest as unknown as Record<string, unknown>;
  if (!m || typeof m !== "object") return { valid: false, errors: ["manifest must be an object"] };
  if (m.manifestVersion !== "1.0") errors.push("manifestVersion must be \"1.0\"");
  if (typeof m.appId !== "string" || !APP_ID_RE.test(m.appId)) errors.push("appId must be a reverse-domain identifier");
  if (typeof m.name !== "string" || m.name.trim() === "") errors.push("name is required");
  if (typeof m.version !== "string" || m.version.trim() === "") errors.push("version is required");
  if (
    typeof m.publicKeyPem !== "string" ||
    !m.publicKeyPem.includes("-----BEGIN PUBLIC KEY-----") ||
    !m.publicKeyPem.includes("-----END PUBLIC KEY-----")
  ) errors.push("publicKeyPem must be a PEM-encoded public key");
  if (!Array.isArray(m.capabilities) || m.capabilities.length === 0) {
    errors.push("capabilities must be a non-empty array");
  } else {
    const seen = new Set<string>();
    (m.capabilities as AppCapability[]).forEach((c, i) => {
      if (!c || typeof c !== "object") { errors.push(`capabilities[${i}] must be an object`); return; }
      if (typeof c.action !== "string" || !ACTION_RE.test(c.action)) errors.push(`capabilities[${i}].action is invalid`);
      else if (seen.has(c.action)) errors.push(`duplicate action: ${c.action}`);
      else seen.add(c.action);
      if (typeof c.description !== "string") errors.push(`capabilities[${i}].description is required`);
      if (!CATEGORIES.has(c.category)) errors.push(`capabilities[${i}].category is invalid`);
      if (!SENSITIVITIES.has(c.sensitivity)) errors.push(`capabilities[${i}].sensitivity is invalid`);
      if (typeof c.requiresOwnerApproval !== "boolean") errors.push(`capabilities[${i}].requiresOwnerApproval must be boolean`);
      if (c.requiredFields !== undefined) {
        if (!Array.isArray(c.requiredFields) || c.requiredFields.some((f) => typeof f !== "string" || f === "")) {
          errors.push(`capabilities[${i}].requiredFields must be an array of non-empty strings`);
        } else if (new Set(c.requiredFields).size !== c.requiredFields.length) {
          errors.push(`capabilities[${i}].requiredFields contains duplicates`);
        }
      }
    });
  }
  return { valid: errors.length === 0, errors };
}

export class ManifestRegistry {
  private readonly manifests = new Map<string, AppCapabilityManifest>();

  register(manifest: AppCapabilityManifest): void {
    const r = validateManifest(manifest);
    if (!r.valid) throw new Error(`Invalid manifest: ${r.errors.join("; ")}`);
    this.manifests.set(manifest.appId, structuredClone(manifest));
  }

  get(appId: string): AppCapabilityManifest | undefined {
    return this.manifests.get(appId);
  }

  list(): AppCapabilityManifest[] {
    return [...this.manifests.values()];
  }

  findCapability(appId: string, action: string): AppCapability | undefined {
    return this.manifests.get(appId)?.capabilities.find((c) => c.action === action);
  }
}
