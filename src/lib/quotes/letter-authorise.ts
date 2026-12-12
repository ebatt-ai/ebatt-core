/**
 * EBATT-870 Sprint 4 — the pure authorise core.
 *
 * Validates the buyer's choices, rebuilds the letter exactly as the preview showed it, compares the
 * hash the screen posted, calls the injected accept exactly once, then stores one letter row. The
 * core is pure composition: no `ee/` import, no zod, no SQL of its own, no `server-only` guard, so
 * the route that wraps it stays the only place that knows about HTTP (Sprint 5).
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import {
  getLetterByQuote,
  letterInsertStatement,
  type AcceptToken,
  type NewQuoteLetter,
  type QuoteLetter,
} from "./letter-store";
import {
  LETTER_AUTHORITY_TEXT_VERSION,
  LETTER_TEMPLATE_VERSION,
  hashLetterText,
  oneLine,
  renderLetterOfIntent,
  resolveEndDate,
  resolveOrder,
  type LetterChoices,
  type LetterContext,
} from "./letter-of-intent";
import type { AcceptanceResult } from "./acceptance-queries";

export type AuthoriseLetterRefusal =
  | "authority_not_confirmed"
  | "missing_signatory"
  | "invalid_order"
  | "invalid_end_date"
  | "stale_letter"
  | "already_authorised";

export interface AuthoriseLetterInput {
  /** 64 hex, case-insensitive at the core. */
  bodySha256: string;
  signatoryName: string;
  signatoryTitle: string;
  authorityConfirmed: boolean;
  /** Defaults to letterDate + 30. */
  endDate?: string | null;
  /** Defaults to the P07 order. */
  order?: number[] | null;
  /** Buyer address / phone may be blank (SPEC amendment 4). */
  buyerAddress?: string;
  buyerPhone?: string;
}

/** The legacy accept's stored row, project and timestamp the browser filer consumes. */
export type LegacyAcceptPayload = Pick<
  AcceptanceResult,
  "acceptedResponse" | "projectId" | "acceptedAt"
>;

export type LetterAcceptResult =
  | { ok: true; legacyAccept?: LegacyAcceptPayload }
  | { ok: false; error: string };

/** The accept callback receives the builder whose statements join the accept's own batch. */
export type LetterAccept = (
  build: (token: AcceptToken) => D1PreparedStatement[],
) => Promise<LetterAcceptResult>;

export type AuthoriseLetterResult =
  | { ok: true; letter: QuoteLetter; legacyAccept?: LegacyAcceptPayload }
  | { ok: false; stage: "refused"; error: AuthoriseLetterRefusal }
  | { ok: false; stage: "accept"; error: string };

/** `oneLine`, with a blank result stored as NULL (EBATT-874 amendment 2). */
function oneLineOrNull(value: string | null | undefined, limit?: number): string | null {
  const cleaned = oneLine(value, limit);
  return cleaned === "" ? null : cleaned;
}

/**
 * Refuse before the accept is called; on success the accept runs once and exactly one row holds
 * the quote's slot. The letter row is built before the accept so the guarded insert can join the
 * accept's batch; the pre-generated id is compared after the batch to prove the row is ours.
 * `now` is injectable so a test can pin `authorised_at`; routes omit it.
 */
export async function authoriseLetter(
  db: D1Database,
  context: LetterContext,
  input: AuthoriseLetterInput,
  accept: LetterAccept,
  now: Date = new Date(),
): Promise<AuthoriseLetterResult> {
  if (input.authorityConfirmed !== true) {
    return { ok: false, stage: "refused", error: "authority_not_confirmed" };
  }
  const name = input.signatoryName.trim();
  const title = input.signatoryTitle.trim();
  if (name === "" || title === "") {
    return { ok: false, stage: "refused", error: "missing_signatory" };
  }
  const order = resolveOrder(input.order ?? null);
  if (order === null) {
    return { ok: false, stage: "refused", error: "invalid_order" };
  }
  const endDate = resolveEndDate(context.letterDate, input.endDate ?? null);
  if (endDate === null) {
    return { ok: false, stage: "refused", error: "invalid_end_date" };
  }

  const choices: LetterChoices = {
    endDate,
    order,
    signatoryName: name,
    signatoryTitle: title,
    buyerAddress: input.buyerAddress ?? "",
    buyerPhone: input.buyerPhone ?? "",
  };
  const bodyText = renderLetterOfIntent(context, choices);
  const bodySha256 = await hashLetterText(bodyText);
  if (bodySha256 !== input.bodySha256.trim().toLowerCase()) {
    return { ok: false, stage: "refused", error: "stale_letter" };
  }
  if ((await getLetterByQuote(db, context.quoteId)) !== null) {
    return { ok: false, stage: "refused", error: "already_authorised" };
  }

  // Built before the accept so its insert joins the accept's one batch (EBATT-874 amendment 1).
  const id = crypto.randomUUID();
  const row: NewQuoteLetter = {
    id,
    quoteId: context.quoteId,
    responseId: context.responseId,
    templateVersion: LETTER_TEMPLATE_VERSION,
    bodyText,
    bodySha256,
    signatoryName: name,
    signatoryTitle: title,
    authorityConfirmed: true,
    consentTextVersion: LETTER_AUTHORITY_TEXT_VERSION,
    authorisedAt: now.toISOString(),
    buyerName: oneLineOrNull(name),
    buyerCompany: oneLineOrNull(context.buyerCompany),
    buyerEmail: oneLineOrNull(context.buyerEmail),
    buyerAddress: oneLineOrNull(input.buyerAddress, 300),
    buyerPhone: oneLineOrNull(input.buyerPhone),
    endDate,
  };

  const accepted = await accept((token) => [letterInsertStatement(db, row, token)]);
  if (!accepted.ok) return { ok: false, stage: "accept", error: accepted.error };

  const stored = await getLetterByQuote(db, context.quoteId);
  if (stored === null || stored.id !== id) {
    // The accept committed but this call's guarded insert did not: a plain INSERT where the accept
    // rolled back, or another writer won the unique quote slot. The route maps this to 500.
    return { ok: false, stage: "accept", error: "letter_not_stored" };
  }
  return accepted.legacyAccept === undefined
    ? { ok: true, letter: stored }
    : { ok: true, letter: stored, legacyAccept: accepted.legacyAccept };
}
