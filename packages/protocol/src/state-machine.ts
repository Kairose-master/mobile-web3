import { ALLOWED_TRANSITIONS, TERMINAL_STATES, type ConversionState } from "./constants.js";
import { ProtocolException } from "./errors.js";

export function isValidTransition(from: ConversionState, to: ConversionState): boolean {
  return Object.hasOwn(ALLOWED_TRANSITIONS, from) && ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidTransition(from: ConversionState, to: ConversionState): void {
  if (!isValidTransition(from, to)) {
    throw new ProtocolException("MW3_INVALID_STATE_TRANSITION", `Transition ${from} -> ${to} is not allowed`);
  }
}

/** SETTLED counts as terminal, although a reversal may still start from it. */
export function isTerminalState(state: ConversionState): boolean {
  return TERMINAL_STATES.has(state);
}
