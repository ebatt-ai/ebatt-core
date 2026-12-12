/**
 * ADR-024 exhaustiveness guard. A `switch` over a union that omits a member
 * fails to compile at the call site (the leftover member is not `never`).
 * Reaching it at runtime means untyped data bypassed the union.
 */
export function assertNever(value: never): never {
  throw new Error(`assertNever: unhandled discriminant ${JSON.stringify(value)}`);
}
