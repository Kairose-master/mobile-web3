import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { PROTOCOL_SCHEMAS } from "./schema-definitions.js";
import type { ValidationResult } from "./types.js";

// ajv-formats is CommonJS. Under NodeNext its default import is module.exports,
// and the plugin is available there as `.default` both in the types and at runtime.
const addFormats = addFormatsModule.default;

// strictTypes is off because the spec schemas constrain some fields inside
// if/then and allOf branches without repeating "type".
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false });
addFormats(ajv);
for (const schema of Object.values(PROTOCOL_SCHEMAS)) ajv.addSchema(schema);

function createValidator(name: keyof typeof PROTOCOL_SCHEMAS): (value: unknown) => ValidationResult {
  const validate = ajv.getSchema(PROTOCOL_SCHEMAS[name].$id) as ValidateFunction | undefined;
  if (!validate) throw new Error(`Schema not registered: ${name}`);
  return (value) => {
    if (validate(value)) return { valid: true };
    const errors = (validate.errors ?? []).map(
      (e) => `${e.instancePath || "/"} ${e.message ?? e.keyword}`,
    );
    return { valid: false, errors: [...new Set(errors)] };
  };
}

export const validatePartnerManifest = createValidator("partner-manifest");
export const validateQuote = createValidator("quote");
export const validateConversionRequest = createValidator("conversion-request");
export const validateOwnerApproval = createValidator("owner-approval");
export const validateDelegationMandate = createValidator("delegation-mandate");
export const validateRevocation = createValidator("revocation");
export const validateReceipt = createValidator("receipt");
export const validateWebhookEvent = createValidator("webhook-event");
export const validateError = createValidator("error");
