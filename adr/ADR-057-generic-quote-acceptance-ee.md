# ADR-057: Generic Quote Acceptance in `ee/`, Client-Rendered Accepted-Quote Document

> **TL;DR** A buyer accepts an issued, firm generic quote with one guarded `UPDATE` in
> `ee/quotes/acceptance.ts`: every authorisation and firmness condition sits in the statement's
> `WHERE`, and acceptance writes only the `quotes` row. The accepted-quote PDF is a client-rendered
> copy of the 200 response, filed afterwards through doc-register save as `QUOTE_RESPONSE`. This
> amends ADR-048 rule 5.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-11-08 |
| **Domain** | Architecture / Quotes / Tenancy |
| **Decision-makers** | EBATT-668 spec (v2.0-schema-first), plan revision 1 with operator corrections C1–C7; owner merges the PR |
| **Companion documents** | [ADR-048](ADR-048-system-quotes-one-prime.md), [ADR-052](ADR-052-money-markets-tax.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [OD-7](../docs/multi-tenancy/06-OWNER-DECISIONS.md), [EBATT-668 spec](../docs/agent-comms/EBATT-668/SPEC.md) §2.3–§2.6 and §4, `ee/quotes/acceptance.ts`, `src/app/api/v1/quotes/[id]/accept/route.ts`, `src/components/quotes/AcceptQuoteControl.tsx` |

## Context

ADR-048 rule 5 says "Issued quotes are immutable; changes create a version. Acceptance files the
PDF to the doc register." EBATT-666 delivered the seller side of a generic quote (issue, firmness,
buyer view); EBATT-668 delivers buyer acceptance and the equipment-schedule round trip. Two
constraints shaped the decision:

- **C1: no server-side render.** Measured 2026-11-08: `@react-pdf/renderer`'s `pdf(doc).toBlob()`
  inside workerd aborts with `CompileError: WebAssembly.instantiate(): Wasm code generation
  disallowed by embedder`. The existing server `pdf()` calls in `src/lib/quotes/queries.ts` and
  `src/lib/quotes/acceptance-queries.ts` are a tracked bug, not a precedent. Nothing this spec adds
  may render a PDF server-side.
- **OD-7: quote acceptance lives in `ee/`.** Route handlers must stay under `src/app/`, so the
  accept route remains the HTTP boundary and imports the acceptance module by relative path. This
  creates the first static core → `ee/` import; the licence build seam is deferred to `mt-p7` (C5).

The behaviour that must be true on every accept: only the buyer org may accept, only a write-role
member of it, only while the quote is `issued` and firm, and only for a project the same user owns
in the same tenant. A read-then-write check would let a concurrent request accept twice or accept a
quote whose firmness changed between read and write.

## Decision

1. **One guarded `UPDATE` is the acceptance.** `acceptGenericQuote` (`ee/quotes/acceptance.ts`)
   pre-reads only to classify a refusal; every condition also sits in `ACCEPT_SQL`'s `WHERE`:
   `buyer_org_id = actor.org.id`, `status = 'issued'`, `tax_resolved = 1`, an unexpired
   `valid_until`, every line `confirmation = 'confirmed'`, no line `engine_check = 'fail'`, an
   `owner|admin|member` membership for the caller in that org, and project ownership by the same
   user under the request tenant. A zero-change `UPDATE` is classified from a re-read as
   `already_accepted`, `not_firm` or `not_issued`. Refusals write nothing.
2. **Acceptance writes only `quotes`.** `status = 'accepted'` and `updated_at = acceptedAt` (there
   is no `accepted_at` column, and none is added). Nothing is rendered, uploaded, compensated or
   written to `quote_requests.source_data_json`. The response is the buyer-scoped `QuoteView`
   (`costMinor` and `sourcedFromLineId` null) plus the stored `acceptedAt`.
3. **The accepted-quote document is a client-rendered copy.** `AcceptQuoteControl` renders
   `ee/quotes/AcceptedQuotePDF` in the browser from the 200 view with `pdf().toBlob()` and files the
   bytes through the existing `POST /api/v1/doc-register/save` as `QUOTE_RESPONSE`, status `S3`.
   The same rule applies to the blank equipment schedule, which is rendered from the RFQ's stored
   `source_data_json` and filed through the existing schedules route as `TECH_SCHEDULE`. The server
   does not re-derive or verify these bytes: they are client-rendered copies under the same trust
   model as every other document in the register.
4. **Filing is explicitly non-atomic and the UI must not claim otherwise.** If the tab closes after
   the 200, the quote is `accepted` with no document; the page then offers **Save to project
   documents**. **Download accepted quote** renders only while a `docRegisterId` from a 201 is held,
   and **Status: accepted** comes only from the server view. The word "signed" is never used.
5. **The `q_` prefix dispatches before the legacy body parse.** Generic quote ids carry `q_`;
   the accept route branches on the prefix before `request.json()`, so a bodyless accept answers
   200/409 rather than 400 "Invalid JSON". Non-`q_` ids keep the legacy EBATT-047 path byte-for-byte.
6. **`ee/` is covered by a fence test, not the worker guard.** The worker constraint guard scans
   `src/` only, so a test asserts `ee/` has no server renderer, no Tailwind and no Node builtins.
   A unit-only UI gate is not access control: the route re-authenticates and re-authorises on every
   request; a viewer-role buyer who sees the button receives 403 `read_only`.

## Amendment — EBATT-874 (2026-12-03)

EBATT-874 adds the Letter of Intent that follows a generic or legacy acceptance. It does not
rewrite the decision above; it records four additional rules beside it.

1. **The letter is stored text, not a server-rendered document.** The canonical Letter of Intent is
   the `loi@1` text in `quote_letters` and its SHA-256, written in the same D1 batch as the accept.
   A letter copy is a client-rendered document under rule 3 above; C1 is unchanged.
2. **Clause 7 gates the release.** Buyer contact details reach the supplier only through the one
   `lead_releases` row written when the supplier agrees to clause 7 (`loi-clause7@1`). Acceptance
   alone stores the letter and releases nothing.
3. **The vendor notifications carry no letter and no contact details.** The waiting and reminder
   emails contain the quote id and the `/quotes/{id}/letter/vendor` link only — no letter text and
   no buyer name, company, email, phone or address.
4. **The accepted-quote rules above are unchanged.** Acceptance is still the one guarded `UPDATE`
   in `ee/quotes/acceptance.ts`, and filing a client-rendered copy is still non-atomic, as rules 1,
   3 and 4 above describe.

## Consequences

### Positive

- Authorisation and firmness are a single atomic statement, so two concurrent accepts cannot both
  win and a stale read cannot accept a quote that stopped being firm. The row is unchanged on every
  refusal.
- Acceptance stays cheap: one view read, one ownership read, one `UPDATE`, one re-read. No render,
  no R2 write, no bundle growth on first load (the renderer and `ee/` load only on click).
- The buyer's document is sourced from the server response, not form state, so the filed copy
  matches what the server recorded.
- `QUOTE_RESPONSE` and `TECH_SCHEDULE` already existed; no migration, no new doc type, no schema
  change.

### Negative

- **Filing is non-atomic with acceptance.** A closed tab leaves an accepted quote with no document;
  a reload cannot know whether a copy was filed (no column, no migration), so **Save to project
  documents** can file a second copy. Both are accepted limitations (SPEC §2.3, §2.6).
- **The filed bytes are client-rendered.** The server cannot prove their content; this is the
  register-wide trust model, not a new guarantee.
- **The `ee/` fence is test-only.** `npm run guard:worker` does not scan `ee/`, so a future edit
  could reintroduce a server renderer there undetected outside that test. The build seam for a
  closed licence build is deferred to `mt-p7` (C5).
- **A viewer-role buyer still sees Accept quote and gets a 403.** The UI gate is a courtesy; the
  server refusal is the access control (SPEC §4.7).
- `quotes.updated_at` now carries two meanings over a quote's life (last edit, then acceptance
  time). This is recorded, not fixed; adding `accepted_at` would need a migration.

### Deferred

- A server-verifiable document (render-to-bytes outside the request path, or a signed copy).
- `accepted_at` as a first-class column, and an idempotent "was a copy filed?" record.
- Buyer acceptance notifications, seller-side acceptance visibility and quote versioning after
  acceptance.
- The licence build seam that separates `ee/` from the open-source build (`mt-p7`).

## Alternatives Considered

- **Render the accepted PDF in the route and file it there (ADR-048 rule 5 read literally).**
  Rejected (C1): workerd forbids the Wasm code generation `@react-pdf/renderer` needs; the server
  `pdf()` in the submit post-hook is the tracked bug this spec deliberately avoids.
- **Accept and file in one transaction.** Rejected: D1 and R2 cannot share a transaction, the
  renderer cannot run in the Worker, and the browser must upload the bytes. Non-atomicity is
  accepted and surfaced in the UI instead of hidden.
- **Pre-check the guards in application code and then update.** Rejected: a read/write race can
  accept twice or accept a quote that stopped being firm; ADR-056/EBATT-666's `ISSUE_SQL` pattern
  puts every condition in the `WHERE`, and acceptance follows it.
- **Put acceptance in `src/lib/quotes/`.** Rejected (OD-7): acceptance is licensed functionality and
  belongs in `ee/`; the route stays the HTTP boundary.
- **Add a new doc type or an `accepted_at` column.** Rejected: `QUOTE_RESPONSE` and the existing
  `quotes.status`/`updated_at` carry the data; the spec commits to no migration.

## References

- Spec: [`docs/agent-comms/EBATT-668/SPEC.md`](../docs/agent-comms/EBATT-668/SPEC.md) §2.3–§2.6,
  §4.5–§4.7, §8.A, §9.
- Plan: [`docs/plans/EBATT-668-implementation-plan.md`](../docs/plans/EBATT-668-implementation-plan.md)
  S4.10 and S5.10.
- Related: [ADR-048](ADR-048-system-quotes-one-prime.md) (rule 5 amended),
  [ADR-052](ADR-052-money-markets-tax.md), [ADR-055](ADR-055-one-rfq-pipeline-and-tier-links.md),
  [ADR-056](ADR-056-generic-quote-seller-authorisation.md), ADR-049 (isolation kernel).
- Owner decisions: [`docs/multi-tenancy/06-OWNER-DECISIONS.md`](../docs/multi-tenancy/06-OWNER-DECISIONS.md)
  OD-6, OD-7.
- Evidence: `docs/test-reports/EBATT-668-test-2026-11-08T13-28-47Z.md` (RA-668a–j 10/10 PASS on a
  routes-stripped workerd preview and in CI run 42483525974), `docs/reviews/EBATT-668-review-20261108T131232Z.md`.
