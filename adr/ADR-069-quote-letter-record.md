# ADR-069: Store the Letter of Intent as one canonical hashed record per quote

> **TL;DR** The buyer's authorised Letter of Intent is one `quote_letters` row per quote: the
> canonical `loi@1` text plus its SHA-256, template and consent versions, signatory and the UTC
> authorisation time. `quote_id` spans two parent tables, so it is not a foreign key. Authorisation
> runs the existing atomic accept and then inserts the letter; the switch-off default is unchanged.
> No server-rendered PDF is produced: the text and its hash are the record (ADR-057 C1).

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-03 |
| **Domain** | Architecture / Quotes / Legal record / D1 |
| **Decision-makers** | EBATT-870 spec v2.0-schema-first (programme `buyer-identity-loi-2026-12`, item P04), operator amendments 1–10 and the 2026-12-04 amendment, plan §12.8 and §16.11 |
| **Companion documents** | [ADR-048](ADR-048-system-quotes-one-prime.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [ADR-057](ADR-057-generic-quote-acceptance-ee.md), [`migrations/0117_quote-letters.sql`](../migrations/0117_quote-letters.sql), [EBATT-870 spec](../docs/agent-comms/EBATT-870/SPEC.md), [plan](../docs/plans/EBATT-870-implementation-plan.md) |

## Context

The programme's P04 item adds a versioned Letter of Intent that a buyer reads and authorises before a
quote is accepted. Under `LETTER_OF_INTENT_ENABLED` both accept paths — the legacy response accept and
the generic `q_` accept — enter the letter screen instead of accepting, so the buyer's authority and
the exact text they saw have to be recorded. The spec fixes the text as `loi@1`, the authority
wording as `loi-authority@1`, and requires the persisted record to be the canonical text plus its
SHA-256. ADR-057 C1 already established that `@react-pdf/renderer` cannot render inside workerd, so a
PDF cannot be the record. No release or email is part of P04; P05 extends the authorise step and P06
turns the switch on.

Two shapes force a decision. First, a quote id is either a `quote_requests.id` (legacy) or a `quotes`
id (`q_`), so one column can reference two parents and SQLite cannot declare it as a foreign key.
Second, a stale-hash refusal must happen before the accept, and a second authorise must write nothing,
so the unique quote slot and the "already authorised" outcome both have to be enforced by the table,
not only by the route.

## Decision

1. **One canonical record per quote.** `quote_letters` stores `body_text`, its lowercase
   `body_sha256`, `template_version` (`loi@1`), the signatory name and title, `authority_confirmed`,
   `consent_text_version` (`loi-authority@1`) and `authorised_at`. The unique index on `quote_id`
   makes the record one-per-quote; a later insert cannot create a second letter.
2. **`quote_id` is not a foreign key; `response_id` is the legacy response only.** The column spans
   `quote_requests` and `quotes` by design, and the comment on migration `0117` records why. On the
   `q_` path `response_id` is `NULL`, with a partial index over only the non-null rows. The store
   reads per path rather than joining across two parents.
3. **The consent text is versioned separately from the body.** `authority_confirmed` and
   `consent_text_version` record what the buyer agreed to, so a later wording change can be
   identified against the stored row; `authorised_at` is a column and is not embedded in the hashed
   body, so the previewed hash and the authorised hash are the same text.
4. **Authorisation is an accept then an insert, with `INSERT OR IGNORE` and a read-back.** The
   authorise core validates the tick, signatory, order and end date, rebuilds the text, compares the
   displayed hash, calls the existing atomic accept exactly once, then writes the letter. A duplicate
   call is refused as `already_authorised` and the first row is returned unchanged. P04's two-step
   window (accepted with no letter if the insert fails) is dark until P05 folds both writes into one
   batch; the route returns 500 and logs the failure rather than claiming success.
5. **The migration is additive and operator-applied.** `0117` creates one STRICT table, no `CHECK`,
   no trigger and no data rewrite, and the operator applies it at the deploy gate before the worker
   deploys. The renderer is pure and deterministic; every interpolated value passes `oneLine()` so
   typed or stored text cannot inject a clause or a line break.
6. **The switch is a request-time Worker secret.** `LETTER_OF_INTENT_ENABLED` is read from
   `process.env` and is true only for the exact string `"true"`. It is not a `NEXT_PUBLIC_*`
   variable and no default is committed to `wrangler.jsonc`; the owner sets it with
   `wrangler secret put` after P05 and P06. Absent means today's acceptance behaviour, and the
   letter routes answer 404.

## Consequences

**Positive**

- The record proves the exact text the buyer authorised: the stored body and hash are enough to
  re-derive and compare the letter without a PDF, and the template and consent versions make a later
  wording change traceable.
- Both accept paths share one table and one authorise core, so the legacy and `q_` flows cannot drift
  in what they store.
- The unique quote index makes "already authorised" a database outcome, not a race between two
  requests that both passed an application check.
- The switch-off default is byte-unchanged: no row is written, no route answers, and no committed
  deployment variable can turn the feature on by accident.

**Negative**

- P04's accept-then-insert is not one transaction: an insert failure after a successful accept leaves
  an accepted quote with no letter and returns 500. This is accepted only because the switch stays
  off through P04 and P05, and P05 must replace it with one batch before the switch can be turned on.
- `quote_id` has no referential integrity, so a deleted parent can leave an orphan letter row; the
  read paths resolve the quote first and return no letter when the quote is gone.
- The record is not a contract and does not release or email anything; P05's release remains the
  point at which supplier contact happens.

**Deferred**

- The accept and letter write become one atomic batch, and the lead release, vendor access, emails
  and reminder arrive in P05. The switch-on checklist and final wording review are P06.
- No PDF is generated or stored; a client-rendered copy, if ever needed, follows ADR-057's copy
  model and is not this record.

## Alternatives Considered

- **Store a rendered PDF as the record.** Rejected: ADR-057 C1 and the Workers runtime cannot render
  `@react-pdf/renderer` server-side, and a copy would not prove the text the browser displayed.
- **Reuse columns on `quote_responses` or `quotes`.** Rejected: the record must span two parent
  tables, and adding letter fields to either parent would mix a per-quote record into a per-response
  or per-generic-quote row and complicate the unique-slot rule.
- **Hash the authorisation timestamp and consent into the body.** Rejected: the previewed hash must
  equal the authorised hash, and consent is answered at authorise time, so those values are stored
  beside the body instead.
- **One table per accept path.** Rejected: two tables would duplicate the record shape and let the
  legacy and `q_` flows disagree about what a letter is.

## References

- EBATT-870 spec: `docs/agent-comms/EBATT-870/SPEC.md` (§2, §4.4–§4.6, §6, §9).
- EBATT-870 plan: `docs/plans/EBATT-870-implementation-plan.md` (§12.8, §16.11).
- [ADR-048](ADR-048-system-quotes-one-prime.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md),
  [ADR-057](ADR-057-generic-quote-acceptance-ee.md).
- `migrations/0117_quote-letters.sql`, `src/lib/quotes/letter-store.ts`,
  `src/lib/quotes/letter-of-intent.ts`, `src/lib/quotes/letter-authorise.ts`.
