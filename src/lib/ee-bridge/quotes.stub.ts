/** EBATT-915: the absent-layer accept stub copied over `quotes.ts` when the commercial tree is removed. */
import "server-only";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { QuoteView } from "@/lib/quotes/quote-types";

export type CommercialLayerError = "commercial_layer_required";
export type AcceptQuoteError =
  | "quote_not_found"
  | "not_buyer"
  | "read_only"
  | "already_accepted"
  | "not_issued"
  | "not_firm"
  | "project_missing"
  | "project_access_denied"
  | CommercialLayerError;
export type AcceptQuoteResult =
  | { ok: true; view: QuoteView; acceptedAt: string }
  | { ok: false; error: AcceptQuoteError };
export type AcceptQuoteArgs = [
  db: D1Database,
  quoteId: string,
  actor: ActorContext | undefined,
  caller: { userId: string; tenantId: string },
  now?: Date,
  extra?: (token: string) => D1PreparedStatement[],
];

/** Same argument tuple as the commercial core; refuses before touching D1. */
export async function acceptGenericQuote(..._args: AcceptQuoteArgs): Promise<AcceptQuoteResult> {
  return { ok: false, error: "commercial_layer_required" };
}
