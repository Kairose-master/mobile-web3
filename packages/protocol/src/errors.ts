import { MW3_ERROR_CODES, type Mw3ErrorCode } from "./constants.js";
import type { ProtocolError } from "./types.js";

export const ERROR_TYPE_BASE_URI = "https://mobile-web3.dev/spec/v1/errors/";

export interface ProtocolErrorOptions {
  title?: string;
  /** URI reference identifying this occurrence. */
  instance?: string;
  requestId?: string;
}

/** Status and retryable are fixed by the code and cannot be overridden. */
export function createProtocolError(
  code: Mw3ErrorCode,
  detail: string,
  opts: ProtocolErrorOptions = {},
): ProtocolError {
  const { status, retryable, title } = MW3_ERROR_CODES[code];
  return {
    type: `${ERROR_TYPE_BASE_URI}${code}`,
    title: opts.title ?? title,
    status,
    detail,
    code,
    retryable,
    ...(opts.instance !== undefined && { instance: opts.instance }),
    ...(opts.requestId !== undefined && { requestId: opts.requestId }),
  };
}

export class ProtocolException extends Error {
  readonly problem: ProtocolError;

  constructor(code: Mw3ErrorCode, detail: string, opts: ProtocolErrorOptions & { cause?: unknown } = {}) {
    super(detail, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "ProtocolException";
    this.problem = createProtocolError(code, detail, opts);
  }

  get code(): Mw3ErrorCode {
    return this.problem.code;
  }

  get status(): number {
    return this.problem.status;
  }

  get retryable(): boolean {
    return this.problem.retryable;
  }

  toJSON(): ProtocolError {
    return this.problem;
  }
}
