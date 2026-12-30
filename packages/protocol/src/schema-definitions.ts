// Embedded copies of docs/spec/v1/schemas/*.schema.json, so the package works standalone.
// The unit tests fail if these drift from the spec files.

export type JsonSchemaObject = { $id: string; [keyword: string]: unknown };

export const partnerManifestSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/partner-manifest.schema.json",
  title: "PartnerManifest",
  description: "Partner identity, settlement domain, keys and capabilities, served at GET /v1/manifest.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "partnerId",
    "displayName",
    "assetSymbol",
    "assetDecimals",
    "okrwDecimals",
    "chainId",
    "verifyingContract",
    "partnerIdHash",
    "keys",
    "capabilities",
    "conformanceLevel"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    partnerId: {
      $ref: "#/$defs/identifier"
    },
    displayName: {
      type: "string",
      minLength: 1,
      maxLength: 256
    },
    assetSymbol: {
      type: "string",
      minLength: 1,
      maxLength: 32
    },
    assetDecimals: {
      type: "integer",
      minimum: 0,
      maximum: 255
    },
    okrwDecimals: {
      type: "integer",
      const: 18
    },
    chainId: {
      $ref: "#/$defs/chainId"
    },
    verifyingContract: {
      $ref: "#/$defs/address"
    },
    partnerIdHash: {
      $ref: "#/$defs/bytes32",
      description: "keccak256(utf8(partnerId)); equals the EIP-712 domain salt."
    },
    keys: {
      type: "array",
      minItems: 1,
      items: {
        $ref: "#/$defs/partnerKey"
      }
    },
    capabilities: {
      type: "array",
      uniqueItems: true,
      items: {
        type: "string",
        minLength: 1
      }
    },
    conformanceLevel: {
      type: "integer",
      enum: [
        1,
        2,
        3
      ]
    },
    erc8004AgentRegistry: {
      $ref: "#/$defs/erc8004AgentRegistry"
    },
    webhookPublicEndpoints: {
      type: "array",
      uniqueItems: true,
      items: {
        type: "string",
        format: "uri"
      },
      description: "Public webhook receiver URLs. Production endpoints SHOULD use HTTPS."
    }
  },
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    chainId: {
      type: "integer",
      minimum: 1,
      maximum: 9007199254740991,
      description: "EVM chain ID."
    },
    identifier: {
      type: "string",
      minLength: 1,
      maxLength: 256,
      description: "Opaque, case-sensitive identifier."
    },
    partnerKey: {
      type: "object",
      additionalProperties: false,
      required: [
        "kid",
        "algorithm",
        "publicKey",
        "status",
        "validFrom"
      ],
      properties: {
        kid: {
          $ref: "#/$defs/identifier",
          description: "Key ID, unique within the manifest."
        },
        algorithm: {
          type: "string",
          enum: [
            "Ed25519",
            "secp256k1"
          ]
        },
        publicKey: {
          type: "string",
          minLength: 1,
          description: "Encoded public key for the declared algorithm."
        },
        status: {
          type: "string",
          enum: [
            "active",
            "rotating",
            "revoked"
          ]
        },
        validFrom: {
          $ref: "#/$defs/unixSeconds"
        },
        validUntil: {
          $ref: "#/$defs/unixSeconds"
        }
      }
    },
    erc8004AgentRegistry: {
      type: "object",
      additionalProperties: false,
      required: [
        "agentRegistry"
      ],
      properties: {
        agentRegistry: {
          type: "string",
          pattern: "^eip155:[0-9]+:0x[0-9a-fA-F]{40}$",
          description: "Registry reference: eip155:{chainId}:{identityRegistry}."
        },
        agentId: {
          $ref: "#/$defs/uintString",
          description: "Agent token ID in the identity registry."
        }
      },
      description: "Optional metadata for ERC-8004, a DRAFT standard (https://eips.ethereum.org/EIPS/eip-8004). Not required for conformance."
    }
  }
};

export const quoteSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/quote.schema.json",
  title: "Quote",
  description: "Time-limited conversion quote.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "quoteId",
    "quoteHash",
    "partnerId",
    "direction",
    "userId",
    "assetSymbol",
    "amountIn",
    "amountOut",
    "rateNumerator",
    "rateDenominator",
    "appPoolAddress",
    "issuedAt",
    "expiresAt"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    quoteId: {
      $ref: "#/$defs/identifier"
    },
    quoteHash: {
      $ref: "#/$defs/bytes32"
    },
    partnerId: {
      $ref: "#/$defs/identifier"
    },
    direction: {
      $ref: "#/$defs/direction"
    },
    userId: {
      $ref: "#/$defs/identifier"
    },
    assetSymbol: {
      type: "string",
      minLength: 1,
      maxLength: 32
    },
    amountIn: {
      $ref: "#/$defs/uintString",
      description: "Input amount in minor units of the source asset."
    },
    amountOut: {
      $ref: "#/$defs/uintString",
      description: "Output amount in minor units of the destination asset."
    },
    rateNumerator: {
      $ref: "#/$defs/uintString"
    },
    rateDenominator: {
      allOf: [
        {
          $ref: "#/$defs/uintString"
        }
      ],
      pattern: "[1-9]",
      description: "Rate denominator; must be non-zero."
    },
    bonusAmountOut: {
      $ref: "#/$defs/uintString",
      description: "Bonus in minor units of the destination asset."
    },
    appPoolAddress: {
      $ref: "#/$defs/address"
    },
    issuedAt: {
      $ref: "#/$defs/unixSeconds"
    },
    expiresAt: {
      $ref: "#/$defs/unixSeconds"
    }
  },
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    identifier: {
      type: "string",
      minLength: 1,
      maxLength: 256,
      description: "Opaque, case-sensitive identifier."
    },
    direction: {
      type: "string",
      enum: [
        "outbound",
        "inbound"
      ],
      description: "outbound = app points to OKRW; inbound = OKRW to app points."
    }
  }
};

export const conversionRequestSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/conversion-request.schema.json",
  title: "ConversionRequest",
  description: "Body of POST /v1/conversions. Receivers must also check that fields repeated in approval.message match this object.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "conversionId",
    "partnerId",
    "quoteId",
    "quoteHash",
    "direction",
    "userId",
    "agentId",
    "amountIn",
    "amountOut",
    "recipient",
    "approval",
    "requestedAt"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    conversionId: {
      $ref: "#/$defs/bytes32"
    },
    partnerId: {
      $ref: "#/$defs/identifier"
    },
    quoteId: {
      $ref: "#/$defs/identifier"
    },
    quoteHash: {
      $ref: "#/$defs/bytes32"
    },
    direction: {
      $ref: "#/$defs/direction"
    },
    userId: {
      $ref: "#/$defs/identifier"
    },
    agentId: {
      $ref: "#/$defs/identifier"
    },
    erc8004AgentId: {
      type: "string",
      minLength: 1,
      description: "Optional ERC-8004 (DRAFT) agent ID."
    },
    amountIn: {
      $ref: "#/$defs/uintString"
    },
    amountOut: {
      $ref: "#/$defs/uintString"
    },
    recipient: {
      $ref: "#/$defs/address"
    },
    approval: {
      $ref: "owner-approval.schema.json",
      description: "Embedded OwnerApproval object."
    },
    mandateId: {
      $ref: "#/$defs/bytes32",
      description: "Delegation mandate the request relies on."
    },
    requestedAt: {
      $ref: "#/$defs/unixSeconds"
    }
  },
  allOf: [
    {
      if: {
        properties: {
          direction: {
            const: "outbound"
          }
        },
        required: [
          "direction"
        ]
      },
      then: {
        properties: {
          approval: {
            properties: {
              message: {
                properties: {
                  direction: {
                    const: 0
                  }
                }
              }
            }
          }
        }
      }
    },
    {
      if: {
        properties: {
          direction: {
            const: "inbound"
          }
        },
        required: [
          "direction"
        ]
      },
      then: {
        properties: {
          approval: {
            properties: {
              message: {
                properties: {
                  direction: {
                    const: 1
                  }
                }
              }
            }
          }
        }
      }
    }
  ],
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    identifier: {
      type: "string",
      minLength: 1,
      maxLength: 256,
      description: "Opaque, case-sensitive identifier."
    },
    direction: {
      type: "string",
      enum: [
        "outbound",
        "inbound"
      ],
      description: "outbound = app points to OKRW; inbound = OKRW to app points."
    }
  }
};

export const ownerApprovalSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/owner-approval.schema.json",
  title: "OwnerApproval",
  description: "Owner signature authorizing one conversion.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "scheme",
    "domain",
    "message",
    "signature"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    scheme: {
      type: "string",
      enum: [
        "eip712",
        "ed25519"
      ]
    },
    domain: {
      $ref: "#/$defs/eip712Domain"
    },
    message: {
      type: "object",
      additionalProperties: false,
      required: [
        "conversionId",
        "quoteHash",
        "partnerIdHash",
        "owner",
        "agent",
        "agentIdHash",
        "direction",
        "amountIn",
        "amountOut",
        "recipient",
        "nonce",
        "deadline"
      ],
      properties: {
        conversionId: {
          $ref: "#/$defs/bytes32"
        },
        quoteHash: {
          $ref: "#/$defs/bytes32"
        },
        partnerIdHash: {
          $ref: "#/$defs/bytes32"
        },
        owner: {
          $ref: "#/$defs/address"
        },
        agent: {
          $ref: "#/$defs/address"
        },
        agentIdHash: {
          $ref: "#/$defs/bytes32"
        },
        direction: {
          type: "integer",
          enum: [
            0,
            1
          ],
          description: "0 = outbound (app points to OKRW); 1 = inbound (OKRW to app points)."
        },
        amountIn: {
          $ref: "#/$defs/uintString"
        },
        amountOut: {
          $ref: "#/$defs/uintString"
        },
        recipient: {
          $ref: "#/$defs/address"
        },
        nonce: {
          $ref: "#/$defs/uintString"
        },
        deadline: {
          $ref: "#/$defs/unixSeconds",
          description: "Last valid time, in Unix seconds; encoded as uint256 when signing."
        }
      }
    },
    signature: {
      type: "string",
      description: "65 bytes for eip712, 64 bytes for ed25519."
    }
  },
  allOf: [
    {
      if: {
        properties: {
          scheme: {
            const: "eip712"
          }
        },
        required: [
          "scheme"
        ]
      },
      then: {
        properties: {
          signature: {
            $ref: "#/$defs/signature65"
          }
        }
      }
    },
    {
      if: {
        properties: {
          scheme: {
            const: "ed25519"
          }
        },
        required: [
          "scheme"
        ]
      },
      then: {
        properties: {
          signature: {
            $ref: "#/$defs/signature64"
          }
        }
      }
    }
  ],
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    signature65: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{130}$",
      description: "65-byte secp256k1 signature (r || s || v) as 0x-prefixed hex."
    },
    signature64: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{128}$",
      description: "64-byte Ed25519 signature as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    chainId: {
      type: "integer",
      minimum: 1,
      maximum: 9007199254740991,
      description: "EVM chain ID."
    },
    eip712Domain: {
      type: "object",
      additionalProperties: false,
      required: [
        "name",
        "version",
        "chainId",
        "verifyingContract",
        "salt"
      ],
      properties: {
        name: {
          type: "string",
          const: "MobileWeb3App2App"
        },
        version: {
          type: "string",
          const: "1"
        },
        chainId: {
          $ref: "#/$defs/chainId"
        },
        verifyingContract: {
          $ref: "#/$defs/address"
        },
        salt: {
          $ref: "#/$defs/bytes32",
          description: "keccak256(utf8(partnerId)); separates signing domains per partner."
        }
      },
      description: "EIP-712 domain (https://eips.ethereum.org/EIPS/eip-712)."
    }
  }
};

export const delegationMandateSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/delegation-mandate.schema.json",
  title: "DelegationMandate",
  description: "Owner-signed EIP-712 mandate giving an agent bounded conversion authority.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "domain",
    "message",
    "signature"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    domain: {
      $ref: "#/$defs/eip712Domain"
    },
    message: {
      type: "object",
      additionalProperties: false,
      required: [
        "mandateId",
        "partnerIdHash",
        "owner",
        "agentIdHash",
        "maxPerTxOkrwMinor",
        "maxWindowOkrwMinor",
        "windowSeconds",
        "allowedDirections",
        "nonce",
        "expiresAt"
      ],
      properties: {
        mandateId: {
          $ref: "#/$defs/bytes32"
        },
        partnerIdHash: {
          $ref: "#/$defs/bytes32"
        },
        owner: {
          $ref: "#/$defs/address"
        },
        agentIdHash: {
          $ref: "#/$defs/bytes32"
        },
        maxPerTxOkrwMinor: {
          $ref: "#/$defs/uintString",
          description: "Per-conversion limit in OKRW minor units."
        },
        maxWindowOkrwMinor: {
          $ref: "#/$defs/uintString",
          description: "Cumulative limit per window in OKRW minor units."
        },
        windowSeconds: {
          type: "integer",
          minimum: 1,
          maximum: 9007199254740991,
          description: "Window length in seconds; encoded as uint256 when signing."
        },
        allowedDirections: {
          type: "integer",
          enum: [
            1,
            2,
            3
          ],
          description: "Bitmask: 1 = outbound, 2 = inbound, 3 = both."
        },
        nonce: {
          $ref: "#/$defs/uintString"
        },
        expiresAt: {
          $ref: "#/$defs/unixSeconds"
        }
      }
    },
    signature: {
      $ref: "#/$defs/signature65"
    }
  },
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    signature65: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{130}$",
      description: "65-byte secp256k1 signature (r || s || v) as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    chainId: {
      type: "integer",
      minimum: 1,
      maximum: 9007199254740991,
      description: "EVM chain ID."
    },
    eip712Domain: {
      type: "object",
      additionalProperties: false,
      required: [
        "name",
        "version",
        "chainId",
        "verifyingContract",
        "salt"
      ],
      properties: {
        name: {
          type: "string",
          const: "MobileWeb3App2App"
        },
        version: {
          type: "string",
          const: "1"
        },
        chainId: {
          $ref: "#/$defs/chainId"
        },
        verifyingContract: {
          $ref: "#/$defs/address"
        },
        salt: {
          $ref: "#/$defs/bytes32",
          description: "keccak256(utf8(partnerId)); separates signing domains per partner."
        }
      },
      description: "EIP-712 domain (https://eips.ethereum.org/EIPS/eip-712)."
    }
  }
};

export const revocationSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/revocation.schema.json",
  title: "Revocation",
  description: "Owner-signed EIP-712 revocation of a mandate, approval or partner key.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "domain",
    "message",
    "signature"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    domain: {
      $ref: "#/$defs/eip712Domain"
    },
    message: {
      type: "object",
      additionalProperties: false,
      required: [
        "targetId",
        "targetKind",
        "owner",
        "nonce",
        "revokedAt"
      ],
      properties: {
        targetId: {
          $ref: "#/$defs/bytes32"
        },
        targetKind: {
          type: "integer",
          enum: [
            0,
            1,
            2
          ],
          description: "0 = mandate, 1 = approval, 2 = partner_key."
        },
        owner: {
          $ref: "#/$defs/address"
        },
        nonce: {
          $ref: "#/$defs/uintString"
        },
        revokedAt: {
          $ref: "#/$defs/unixSeconds"
        }
      }
    },
    signature: {
      $ref: "#/$defs/signature65"
    },
    reason: {
      type: "string",
      maxLength: 1024,
      description: "Human-readable reason; not covered by the signature."
    }
  },
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    signature65: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{130}$",
      description: "65-byte secp256k1 signature (r || s || v) as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    chainId: {
      type: "integer",
      minimum: 1,
      maximum: 9007199254740991,
      description: "EVM chain ID."
    },
    eip712Domain: {
      type: "object",
      additionalProperties: false,
      required: [
        "name",
        "version",
        "chainId",
        "verifyingContract",
        "salt"
      ],
      properties: {
        name: {
          type: "string",
          const: "MobileWeb3App2App"
        },
        version: {
          type: "string",
          const: "1"
        },
        chainId: {
          $ref: "#/$defs/chainId"
        },
        verifyingContract: {
          $ref: "#/$defs/address"
        },
        salt: {
          $ref: "#/$defs/bytes32",
          description: "keccak256(utf8(partnerId)); separates signing domains per partner."
        }
      },
      description: "EIP-712 domain (https://eips.ethereum.org/EIPS/eip-712)."
    }
  }
};

export const receiptSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/receipt.schema.json",
  title: "Receipt",
  description: "Partner-signed record of a conversion and its current lifecycle state.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "receiptId",
    "conversionId",
    "partnerId",
    "state",
    "quoteHash",
    "owner",
    "agentId",
    "direction",
    "amountIn",
    "amountOut",
    "recipient",
    "createdAt",
    "updatedAt",
    "signerKid",
    "signature"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    receiptId: {
      $ref: "#/$defs/identifier"
    },
    conversionId: {
      $ref: "#/$defs/bytes32"
    },
    partnerId: {
      $ref: "#/$defs/identifier"
    },
    state: {
      type: "string",
      enum: [
        "QUOTED",
        "REQUESTED",
        "AWAITING_OWNER_APPROVAL",
        "APPROVED",
        "HELD",
        "ESCROWED",
        "SETTLING",
        "REVERSAL_PENDING",
        "SETTLED",
        "EXPIRED",
        "REJECTED",
        "CANCELED",
        "RELEASED",
        "REFUNDED",
        "REVERSED"
      ]
    },
    quoteHash: {
      $ref: "#/$defs/bytes32"
    },
    owner: {
      $ref: "#/$defs/address"
    },
    agentId: {
      $ref: "#/$defs/identifier"
    },
    direction: {
      $ref: "#/$defs/direction"
    },
    amountIn: {
      $ref: "#/$defs/uintString"
    },
    amountOut: {
      $ref: "#/$defs/uintString"
    },
    recipient: {
      $ref: "#/$defs/address"
    },
    settlementTxHash: {
      $ref: "#/$defs/bytes32"
    },
    createdAt: {
      $ref: "#/$defs/unixSeconds"
    },
    updatedAt: {
      $ref: "#/$defs/unixSeconds"
    },
    signerKid: {
      $ref: "#/$defs/identifier",
      description: "kid of the signing key in the partner manifest."
    },
    signature: {
      anyOf: [
        {
          $ref: "#/$defs/signature65"
        },
        {
          $ref: "#/$defs/signature64"
        }
      ],
      description: "65 bytes for a secp256k1 key, 64 bytes for an Ed25519 key."
    }
  },
  $defs: {
    uintString: {
      type: "string",
      pattern: "^[0-9]+$",
      maxLength: 78,
      description: "Unsigned integer (up to uint256) as a base-10 string."
    },
    address: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{40}$",
      description: "EVM address."
    },
    bytes32: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{64}$",
      description: "32-byte value as 0x-prefixed hex."
    },
    signature65: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{130}$",
      description: "65-byte secp256k1 signature (r || s || v) as 0x-prefixed hex."
    },
    signature64: {
      type: "string",
      pattern: "^0x[0-9a-fA-F]{128}$",
      description: "64-byte Ed25519 signature as 0x-prefixed hex."
    },
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    identifier: {
      type: "string",
      minLength: 1,
      maxLength: 256,
      description: "Opaque, case-sensitive identifier."
    },
    direction: {
      type: "string",
      enum: [
        "outbound",
        "inbound"
      ],
      description: "outbound = app points to OKRW; inbound = OKRW to app points."
    }
  }
};

export const webhookEventSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/webhook-event.schema.json",
  title: "WebhookEvent",
  description: "Webhook body, authenticated by the X-MW3-Signature header.",
  type: "object",
  additionalProperties: false,
  required: [
    "protocolVersion",
    "eventId",
    "eventType",
    "partnerId",
    "occurredAt",
    "data"
  ],
  properties: {
    protocolVersion: {
      type: "string",
      const: "1.0",
      description: "Version of protocol mobile-web3-app2app/v1."
    },
    eventId: {
      $ref: "#/$defs/identifier",
      description: "Same value as X-MW3-Event-Id; use for deduplication."
    },
    eventType: {
      type: "string",
      enum: [
        "conversion.state_changed",
        "mandate.registered",
        "mandate.revoked",
        "key.rotated"
      ]
    },
    partnerId: {
      $ref: "#/$defs/identifier"
    },
    occurredAt: {
      $ref: "#/$defs/unixSeconds"
    },
    data: {
      type: "object",
      additionalProperties: true,
      description: "Event-specific extension map."
    }
  },
  $defs: {
    unixSeconds: {
      type: "integer",
      minimum: 0,
      maximum: 9007199254740991,
      description: "Unix timestamp in seconds (not milliseconds)."
    },
    identifier: {
      type: "string",
      minLength: 1,
      maxLength: 256,
      description: "Opaque, case-sensitive identifier."
    }
  }
};

export const errorSchema: JsonSchemaObject = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://mobile-web3.dev/spec/v1/schemas/error.schema.json",
  title: "Error",
  description: "RFC 9457 Problem Details (https://www.rfc-editor.org/info/rfc9457/) with protocol fields. Each code has a fixed status and retryable value.",
  type: "object",
  additionalProperties: false,
  required: [
    "type",
    "title",
    "status",
    "detail",
    "code",
    "retryable"
  ],
  properties: {
    type: {
      type: "string",
      format: "uri"
    },
    title: {
      type: "string",
      minLength: 1
    },
    status: {
      type: "integer",
      minimum: 400,
      maximum: 599
    },
    detail: {
      type: "string"
    },
    instance: {
      type: "string",
      format: "uri-reference"
    },
    code: {
      type: "string",
      enum: [
        "MW3_INVALID_SCHEMA",
        "MW3_INVALID_SIGNATURE",
        "MW3_DOMAIN_MISMATCH",
        "MW3_UNAUTHORIZED_PARTNER",
        "MW3_OWNER_APPROVAL_REQUIRED",
        "MW3_MANDATE_REVOKED",
        "MW3_LIMIT_EXCEEDED",
        "MW3_INSUFFICIENT_BALANCE",
        "MW3_INSUFFICIENT_LIQUIDITY",
        "MW3_QUOTE_EXPIRED",
        "MW3_APPROVAL_EXPIRED",
        "MW3_NONCE_REPLAY",
        "MW3_IDEMPOTENCY_CONFLICT",
        "MW3_INVALID_STATE_TRANSITION",
        "MW3_NOT_FOUND",
        "MW3_RATE_LIMITED",
        "MW3_SETTLEMENT_FAILED",
        "MW3_PAYMENT_REQUIRED"
      ]
    },
    retryable: {
      type: "boolean"
    },
    requestId: {
      type: "string",
      minLength: 1
    }
  },
  oneOf: [
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_INVALID_SCHEMA"
        },
        status: {
          const: 400
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_INVALID_SIGNATURE"
        },
        status: {
          const: 401
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_DOMAIN_MISMATCH"
        },
        status: {
          const: 401
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_UNAUTHORIZED_PARTNER"
        },
        status: {
          const: 403
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_OWNER_APPROVAL_REQUIRED"
        },
        status: {
          const: 403
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_MANDATE_REVOKED"
        },
        status: {
          const: 403
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_LIMIT_EXCEEDED"
        },
        status: {
          const: 422
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_INSUFFICIENT_BALANCE"
        },
        status: {
          const: 422
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_INSUFFICIENT_LIQUIDITY"
        },
        status: {
          const: 503
        },
        retryable: {
          const: true
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_QUOTE_EXPIRED"
        },
        status: {
          const: 410
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_APPROVAL_EXPIRED"
        },
        status: {
          const: 410
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_NONCE_REPLAY"
        },
        status: {
          const: 409
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_IDEMPOTENCY_CONFLICT"
        },
        status: {
          const: 409
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_INVALID_STATE_TRANSITION"
        },
        status: {
          const: 409
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_NOT_FOUND"
        },
        status: {
          const: 404
        },
        retryable: {
          const: false
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_RATE_LIMITED"
        },
        status: {
          const: 429
        },
        retryable: {
          const: true
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_SETTLEMENT_FAILED"
        },
        status: {
          const: 502
        },
        retryable: {
          const: true
        }
      }
    },
    {
      required: [
        "code",
        "status",
        "retryable"
      ],
      properties: {
        code: {
          const: "MW3_PAYMENT_REQUIRED"
        },
        status: {
          const: 402
        },
        retryable: {
          const: true
        }
      }
    }
  ]
};

export const PROTOCOL_SCHEMAS = {
  "partner-manifest": partnerManifestSchema,
  "quote": quoteSchema,
  "conversion-request": conversionRequestSchema,
  "owner-approval": ownerApprovalSchema,
  "delegation-mandate": delegationMandateSchema,
  "revocation": revocationSchema,
  "receipt": receiptSchema,
  "webhook-event": webhookEventSchema,
  "error": errorSchema,
} as const;
