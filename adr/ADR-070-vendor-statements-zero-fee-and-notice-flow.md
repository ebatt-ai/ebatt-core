# ADR-070: Record vendor statements at a fee of zero, and send the monthly notice only behind its own switch

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-04 |
| **Domain** | Product / Quotes / D1 / Email |
| **Decision-makers** | EBATT-884 spec v2.0-schema-first (programme `commercial-rulings-2026-12`, item CM_S4), owner rulings N3/N4, operator amendments B1–B8, plan §9–§16 |
| **Companion documents** | [ADR-048](ADR-048-system-quotes-one-prime.md), [ADR-052](ADR-052-money-markets-tax.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [`migrations/0121_vendor-statements.sql`](../migrations/0121_vendor-statements.sql), [EBATT-884 spec](../docs/agent-comms/EBATT-884/SPEC.md), [plan](../docs/plans/EBATT-884-implementation-plan.md) |

## Context

The owner ruled (PRD §2, rulings N3/N4) that each accepted order's value is recorded at a fee of
**zero**, that the confirm/challenge loop is built at that fee, and that a rate is decided only once
the confirm rate is known. The spec therefore has to give each vendor a monthly statement of the
quotes buyers accepted, let the vendor confirm or challenge each line, and give the operator the
counts and the confirm rate — while never stating a commission, rate, invoice or "from <date>"
charge anywhere the vendor can read.

Two quote shapes name the same vendor differently. A generic `q_` quote names its seller in
`quotes.seller_org_id`; a legacy quote names its winner through `quote_requests.accepted_response_id`
→ `quote_responses.manufacturer_id` → `manufacturers.org_id`. A statement must merge both into one
vendor view, and a manufacturer with no organisation is allowed (`0086:93`), so the identity has to
fall back to the manufacturer. The operator report must also carry no email address or user id (R10),
because a personal organisation's id is `org_u_<userId>`.

The final sprint adds a **periodic outbound email** to people outside eBatt from the existing
`0 5 * * *` branch. An email cannot be recalled, so the design has to make a double send structurally
impossible and make the owner switch the sending on as a separate act from switching the pages on.

## Decision

1. **The fee is the constant zero.** `STATEMENT_FEE_MINOR = 0`, `fee_minor` defaults to `0` in the
   additive migration, and every mapper is unit-tested to return `0`. No invoice, money movement,
   commission, percentage, tier or "from <date>" wording appears in code, copy, comments, tests or the
   email; a grep test and the Review stage enforce it. A rate is a later owner ruling, not this
   schema.
2. **The statement identity is the vendor organisation, else `manufacturer:<id>`.** One vendor sees
   one statement across its generic and legacy accepted quotes. The operator report groups on the
   same key and exposes only an opaque `vendorKey` plus a display label; a challenge reason has any
   email-shaped substring replaced with `[email removed]` before it is returned, and the stored
   reason is not altered (B1). The report selects no email column.
3. **The storage is two additive STRICT tables in `migrations/0121_vendor-statements.sql`.**
   `statement_line_verdicts` is unique on `(quote_kind, quote_ref)`, so one quote has one verdict.
   `statement_notices` is unique on `(vendor_kind, vendor_ref, period)`, so one vendor has one notice
   per month. Both are `STRICT`; there is no `CHECK`, `DROP`, table rebuild or backfill. The migration
   is operator-applied at the deploy gate.
4. **The verdict write carries the vendor predicate in the statement (B5).** `ON CONFLICT … DO UPDATE
   … WHERE statement_line_verdicts.vendor_kind = excluded.vendor_kind AND …vendor_ref = …`, and a
   zero `meta.changes` is a 404. A second vendor cannot overwrite the first vendor's line even if the
   application check is wrong.
5. **The read paths are parameterised and avoid `quote_requests`.** The legacy statement reads
   `quote_responses` (accept time `reviewed_at`, reference `quote_request_id`) and `manufacturers`,
   never the org-owned `quote_requests`, so the org-scope annotation count stays at zero. Recipient
   resolution reuses `resolveVendorEmail` from the Letter-of-Intent path (read-only) plus a
   manufacturer-user fallback; that path is not edited.
6. **Every page, route and tab is dark behind `VENDOR_STATEMENTS_ENABLED`.** The switch is true only
   for the exact string `"true"`, read at request time, absent means off; no default is committed to
   `wrangler.jsonc`. The vendor routes and `/vendor/statements` return 404, the portal has no
   Statements tab, the admin tab is hidden while its probe route answers 404, and `/vendors` renders
   its statement paragraph only while the switch is on (a deviation from the plan item's
   unconditional paragraph, required by rules R6 and R8).
7. **The notice has its own owner switch.** `runStatementNotices` sends only when
   `VENDOR_STATEMENTS_ENABLED === "true"` **and** `VENDOR_STATEMENT_NOTICES_ENABLED === "true"`, so
   the owner can switch statements on, read the operator tab, and start email as a separate act. Each
   vendor's claim, recipient lookup and send is isolated in its own `try`/`catch`; a claim row is
   inserted **before** the send and `sent_at` is set only after a successful send, so a retry within
   the same period claims nothing. Sends carry idempotency key
   `statement/<vendor_kind>/<vendor_ref>/<period>`, run only on UTC days 1–3, and stop after 100
   vendors per run with a log line. The email states the fee as "eBatt charges no fee on them."
   and nothing more.
8. **The full-spec plan was six sprints, not the item's five, and records both sizing deviations.**
   The natural module boundaries did not fit five honest 200-line sprints; the switched `/vendors`
   paragraph is the other recorded deviation. Both are in the spec and the plan.

## Consequences

**Positive**

- The vendor-visible claim and the stored value are the same fact: the fee is `0` in the row, in the
  copy and in the email, and no surface can state a rate the database does not hold.
- One identity key merges a vendor's generic and legacy business, and one unique notice row per
  vendor and period makes a double send a database outcome rather than a race between two runs.
- Claim-before-send plus the idempotency key means a failed send leaves a claimed row with
  `sent_at` NULL and a log line, not a silent double send or a silent drop.
- The second switch lets the owner separate "show statements" from "email vendors", and the
  switch-off default leaves every route, tab and paragraph dark.

**Negative**

- The notice loop caps at 100 vendors per run and re-selects the same `ORDER BY vendor_kind,
  vendor_ref` set on days 2–3, so vendors after the 100th are never notified for that period until
  the query excludes already-claimed vendors. This is open as Reviewer M1 (medium, non-blocking at
  current volume) and is a follow-up.
- The legacy order value may be genuinely unknown and is stored `NULL`, rendered "value not
  recorded", never `0`; a reader that treats `NULL` as zero would overstate certainty.
- The feature was not exercised from the worker: vendor and operator statements need a signed-in
  session. Runtime Acceptance is the 13-leg probe (`scripts/verify-cm-vendor-statements.ts`, RA leg
  4370) against a real preview, not a live production check.
- Two owner-set Worker secrets are required before any vendor sees a statement or receives a notice;
  no agent sets them.

**Deferred**

- Any fee, rate or invoice is deferred to a later owner ruling after the confirm rate is known; this
  ADR records only the constant zero.
- Excluding already-claimed vendors from the notice query (M1) is a follow-up spec.
- Per-quote statement detail pages, PDF statements and a buyer-facing statement are not built.

## Alternatives Considered

- **Record an invoice or a commission at a provisional rate.** Rejected: owner rulings N3/N4 fix the
  fee at zero until the confirm rate is known, and a provisional rate would be a claim the code does
  not own.
- **Key statements by manufacturer only.** Rejected: it splits one organisation's generic and legacy
  business across two statements and contradicts the spec's one-vendor view.
- **One table per quote shape.** Rejected: two tables duplicate the verdict and notice shape and let
  the generic and legacy paths disagree about what a statement is.
- **Send the notice from a new cron expression.** Rejected: the existing `0 5 * * *` branch already
  runs the letter follow-ups, and no new cron, binding or wrangler edit was needed.
- **Reuse `VENDOR_STATEMENTS_ENABLED` for email.** Rejected B3: an irreversible outbound send needs
  its own owner-set switch so statements can be reviewed before any email leaves.
- **Render the `/vendors` paragraph unconditionally.** Rejected: it is a Claim↔Effect breach while
  the feature 404s, so the page is `force-dynamic` and the paragraph is gated by the switch.
- **Expose `vendorRef`/`vendorOrgId` in the operator report.** Rejected B1: a personal organisation
  id embeds the user id; an opaque key plus label keeps R10.

## References

- EBATT-884 spec: `docs/agent-comms/EBATT-884/SPEC.md` (§1–§6, §8.A, §9, amendments B1–B8).
- EBATT-884 plan: `docs/plans/EBATT-884-implementation-plan.md` (§9–§16).
- `migrations/0121_vendor-statements.sql`, `src/lib/statements/**`, `src/lib/cron/statement-notice.ts`,
  `scripts/verify-cm-vendor-statements.ts`, `.github/ra-legs/4370-cm-vendor-statements.sh`.
- [ADR-048](ADR-048-system-quotes-one-prime.md), [ADR-052](ADR-052-money-markets-tax.md),
  [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [ADR-069](ADR-069-quote-letter-record.md).
